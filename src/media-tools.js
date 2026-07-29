const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif']);

export function isSafeImageDataUrl(value = '') {
  return /^data:image\/(?:png|jpe?g|webp|gif);base64,/i.test(String(value));
}

export function validateImageFile(file, { maxBytes = 12 * 1024 * 1024 } = {}) {
  if (!file) throw new Error('请选择图片');
  if (!IMAGE_TYPES.has(file.type) && !file.type.startsWith('image/')) throw new Error('请选择 JPG、PNG、WebP 或 HEIC 图片');
  if (file.size > maxBytes) throw new Error(`图片不能超过 ${Math.round(maxBytes / 1024 / 1024)}MB`);
  return file;
}

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('图片读取失败，请重新选择'));
    reader.readAsDataURL(file);
  });
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.decoding = 'async';
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('图片格式暂不支持，请换一张图片'));
    image.src = src;
  });
}

function canvasToDataUrl(canvas, type = 'image/webp', quality = 0.84) {
  try {
    const value = canvas.toDataURL(type, quality);
    if (value.startsWith('data:image/')) return value;
  } catch {
    // Safari versions without WebP encoding fall through to JPEG.
  }
  return canvas.toDataURL('image/jpeg', quality);
}

export async function optimizeImageFile(file, { maxDimension = 1600, quality = 0.82 } = {}) {
  validateImageFile(file);
  const src = await fileToDataUrl(file);
  const image = await loadImage(src);
  const scale = Math.min(1, maxDimension / Math.max(image.naturalWidth, image.naturalHeight));
  const width = Math.max(1, Math.round(image.naturalWidth * scale));
  const height = Math.max(1, Math.round(image.naturalHeight * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { alpha: false });
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  context.fillStyle = '#fff';
  context.fillRect(0, 0, width, height);
  context.drawImage(image, 0, 0, width, height);
  return canvasToDataUrl(canvas, 'image/webp', quality);
}

export async function openAvatarCropper(file, { portal, title = '裁剪头像', onSave, onCancel } = {}) {
  validateImageFile(file);
  const src = await fileToDataUrl(file);
  const image = await loadImage(src);
  if (!portal) throw new Error('缺少裁剪容器');

  const previous = portal.innerHTML;
  portal.innerHTML = `<div class="overlay crop-overlay"><section class="modal crop-modal" role="dialog" aria-modal="true" aria-labelledby="cropTitle">
    <div class="modal-head"><div><h2 id="cropTitle">${title}</h2><p class="tiny muted">拖动图片调整位置，滑动控制缩放</p></div><button class="btn btn-ghost btn-icon" data-crop-cancel aria-label="取消裁剪">×</button></div>
    <div class="modal-body crop-body">
      <div class="crop-stage" id="cropStage"><canvas id="cropCanvas" width="512" height="512" aria-label="头像裁剪预览"></canvas><div class="crop-mask" aria-hidden="true"></div><div class="crop-hint">拖动调整</div></div>
      <div class="crop-toolbar"><span aria-hidden="true">−</span><input id="cropZoom" class="crop-range" type="range" min="1" max="3" step="0.01" value="1" aria-label="缩放头像"><span aria-hidden="true">＋</span></div>
      <div class="crop-actions"><button class="btn btn-secondary" type="button" data-crop-reset>重新居中</button><button class="btn btn-primary" type="button" data-crop-save>使用此头像</button></div>
    </div>
  </section></div>`;

  const canvas = portal.querySelector('#cropCanvas');
  const stage = portal.querySelector('#cropStage');
  const zoomInput = portal.querySelector('#cropZoom');
  const context = canvas.getContext('2d', { alpha: false });
  const crop = { zoom: 1, offsetX: 0, offsetY: 0, dragging: false, pointerId: null, lastX: 0, lastY: 0 };

  function metrics() {
    const baseScale = Math.max(canvas.width / image.naturalWidth, canvas.height / image.naturalHeight);
    const scale = baseScale * crop.zoom;
    const width = image.naturalWidth * scale;
    const height = image.naturalHeight * scale;
    return { scale, width, height, maxX: Math.max(0, (width - canvas.width) / 2), maxY: Math.max(0, (height - canvas.height) / 2) };
  }

  function clamp() {
    const { maxX, maxY } = metrics();
    crop.offsetX = Math.min(maxX, Math.max(-maxX, crop.offsetX));
    crop.offsetY = Math.min(maxY, Math.max(-maxY, crop.offsetY));
  }

  function draw() {
    clamp();
    const { width, height } = metrics();
    const x = (canvas.width - width) / 2 + crop.offsetX;
    const y = (canvas.height - height) / 2 + crop.offsetY;
    context.fillStyle = '#f2ece5';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = 'high';
    context.drawImage(image, x, y, width, height);
  }

  function reset() {
    crop.zoom = 1;
    crop.offsetX = 0;
    crop.offsetY = 0;
    zoomInput.value = '1';
    draw();
  }

  function close(cancelled = false) {
    portal.innerHTML = previous;
    if (cancelled) onCancel?.();
  }

  zoomInput.addEventListener('input', () => {
    crop.zoom = Number(zoomInput.value);
    draw();
  }, { passive: true });

  stage.addEventListener('pointerdown', (event) => {
    crop.dragging = true;
    crop.pointerId = event.pointerId;
    crop.lastX = event.clientX;
    crop.lastY = event.clientY;
    stage.setPointerCapture?.(event.pointerId);
    stage.classList.add('is-dragging');
  });
  stage.addEventListener('pointermove', (event) => {
    if (!crop.dragging || event.pointerId !== crop.pointerId) return;
    const rect = canvas.getBoundingClientRect();
    const ratio = canvas.width / rect.width;
    crop.offsetX += (event.clientX - crop.lastX) * ratio;
    crop.offsetY += (event.clientY - crop.lastY) * ratio;
    crop.lastX = event.clientX;
    crop.lastY = event.clientY;
    draw();
  });
  const stopDrag = (event) => {
    if (event.pointerId !== crop.pointerId) return;
    crop.dragging = false;
    crop.pointerId = null;
    stage.classList.remove('is-dragging');
  };
  stage.addEventListener('pointerup', stopDrag);
  stage.addEventListener('pointercancel', stopDrag);

  portal.querySelector('[data-crop-reset]').addEventListener('click', reset);
  portal.querySelectorAll('[data-crop-cancel]').forEach((button) => button.addEventListener('click', () => close(true)));
  portal.querySelector('[data-crop-save]').addEventListener('click', async () => {
    const button = portal.querySelector('[data-crop-save]');
    button.disabled = true;
    button.textContent = '处理中…';
    draw();
    const dataUrl = canvasToDataUrl(canvas, 'image/webp', 0.86);
    close(false);
    await onSave?.(dataUrl);
  });

  draw();
  requestAnimationFrame(() => stage.focus?.());
}
