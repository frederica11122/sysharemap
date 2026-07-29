export const currentUser = {
  id: 'u1',
  name: '王奕',
  initials: 'WY',
  avatar: 'linear-gradient(135deg,#efb78f,#d9786f)',
  status: '把今天收进地图里',
};

export const rooms = [
  {
    id: 'r1',
    name: '周末不失联',
    subtitle: '今天也要交换生活碎片',
    theme: 'peach',
    unread: 3,
    inviteCode: 'A7KM29',
    inviteLink: '#/join/A7KM29',
    members: ['u1', 'u2', 'u3', 'u4', 'u5'],
  },
  {
    id: 'r2',
    name: '我们的小地图',
    subtitle: '距离很远，今天也在一起',
    theme: 'lavender',
    unread: 0,
    inviteCode: 'LOVE21',
    inviteLink: '#/join/LOVE21',
    members: ['u1', 'u3'],
  },
];

export const members = [
  { id: 'u1', name: '王奕', initials: 'WY', avatar: 'linear-gradient(135deg,#efb78f,#d9786f)', online: true, stale: false, updated: '刚刚', x: 47, y: 48, lat: 22.53332, lng: 114.05545, status: '在工作室', color: '#db806c' },
  { id: 'u2', name: 'Fayee', initials: 'FY', avatar: 'linear-gradient(135deg,#d5c5ef,#9c8bd7)', online: true, stale: false, updated: '2分钟前', x: 68, y: 28, lat: 22.51682, lng: 113.94246, status: '午饭中', color: '#9784cf' },
  { id: 'u3', name: 'Willow', initials: 'WL', avatar: 'linear-gradient(135deg,#bfd8c3,#7caf90)', online: true, stale: false, updated: '5分钟前', x: 31, y: 35, lat: 22.54116, lng: 114.06042, status: '在路上', color: '#77a689' },
  { id: 'u4', name: '椒盐小王', initials: 'JW', avatar: 'linear-gradient(135deg,#ecdca1,#d1a950)', online: false, stale: false, updated: '38分钟前', x: 61, y: 65, lat: 22.55921, lng: 113.88431, status: '开会中', color: '#c29b49' },
  { id: 'u5', name: '阿喵', initials: 'AM', avatar: 'linear-gradient(135deg,#bdd9ea,#79aeca)', online: false, stale: true, updated: '3小时前', x: 79, y: 56, lat: 22.54863, lng: 114.11754, status: '位置较久未更新', color: '#6fa7c4' },
];

export const seedPosts = [
  {
    id: 'p1', authorId: 'u2', type: 'image', body: '今天的午饭很像一本颜色很好的杂志。', status: '吃饭中', time: '12:40', date: '2026-07-29', x: 67, y: 27, lat: 22.51705, lng: 113.94308,
    photo: 'photo-peach', location: '南山区 · 海岸城附近', mentions: ['u1'], reactions: { '❤️': 3, '👀': 1 }, comments: [
      { id: 'c1', authorId: 'u1', body: '这个摆盘也太好看了！', time: '12:44' },
      { id: 'c2', authorId: 'u3', body: '等我，下次一起去。', time: '12:48' },
    ],
  },
  {
    id: 'p2', authorId: 'u1', type: 'text', body: '下午的光终于从窗边绕进来了，今天也许会是顺利的一天。', status: '工作中', time: '11:56', date: '2026-07-29', x: 48, y: 49, lat: 22.53376, lng: 114.05591,
    location: '福田区 · 创意园', mentions: [], reactions: { '🥹': 2, '👍': 1 }, comments: [],
  },
  {
    id: 'p3', authorId: 'u3', type: 'status', body: '在去见客户的路上，地铁冷气开得像冬天。', status: '在路上', time: '11:20', date: '2026-07-29', x: 33, y: 36, lat: 22.54078, lng: 114.05892,
    location: '地铁 2 号线', mentions: ['u4'], reactions: { '😂': 4 }, comments: [
      { id: 'c3', authorId: 'u4', body: '到了告诉我，我去楼下接你。', time: '11:24' },
    ],
  },
  {
    id: 'p4', authorId: 'u4', type: 'image', body: '会议室的白板终于写满，准备收工。', status: '开会中', time: '10:35', date: '2026-07-29', x: 60, y: 64, lat: 22.55955, lng: 113.88523,
    photo: 'photo-blue', location: '宝安区 · 科技园', mentions: [], reactions: { '👍': 3, '❤️': 1 }, comments: [],
  },
  {
    id: 'p5', authorId: 'u5', type: 'image', body: '早上路过的花店，把今天的心情调亮了一点。', status: '散步中', time: '09:42', date: '2026-07-29', x: 78, y: 55, lat: 22.54821, lng: 114.11801,
    photo: 'photo-green', location: '罗湖区 · 东门老街', mentions: [], reactions: { '❤️': 5 }, comments: [],
  },
  {
    id: 'p6', authorId: 'u1', type: 'status', body: '今天第一杯咖啡，开始工作。', status: '工作中', time: '09:18', date: '2026-07-29', x: 46, y: 50, lat: 22.53315, lng: 114.05488,
    location: '福田区 · 创意园', mentions: [], reactions: { '👍': 2 }, comments: [],
  },
  {
    id: 'p7', authorId: 'u3', type: 'image', body: '昨晚的晚霞，迟到一天发出来。', status: '下班啦', time: '19:22', date: '2026-07-28', x: 28, y: 42, lat: 22.48056, lng: 113.94262,
    photo: 'photo-purple', location: '深圳湾公园', mentions: ['u1', 'u2'], reactions: { '❤️': 6, '🥹': 2 }, comments: [],
  },
  {
    id: 'p8', authorId: 'u2', type: 'text', body: '终于结束今天的工作，晚安地图。', status: '到家了', time: '23:01', date: '2026-07-28', x: 70, y: 30, lat: 22.51912, lng: 113.93672,
    location: '南山区', mentions: [], reactions: { '❤️': 2 }, comments: [],
  },
];

export const report = {
  date: '2026年7月29日',
  roomName: '周末不失联',
  summary: '大家散落在城市的不同角落，但午饭与下班时分，生活还是悄悄对上了频率。',
  keywords: ['午饭', '工作', '在路上', '夏日光线'],
  stats: [
    ['5', '活跃成员'],
    ['6', '今日记录'],
    ['14', '次回应'],
    ['4', '个区域'],
  ],
  timeline: [
    ['09:18', '王奕用一杯咖啡开启今天'],
    ['11:20', 'Willow 在地铁上分享了赶路时刻'],
    ['12:40', 'Fayee 的午饭成为今天互动最多的照片'],
    ['15:30', '三位成员在不同地方同时处于工作状态'],
    ['18:30', '今天的地图准备进入下班时间'],
  ],
};
