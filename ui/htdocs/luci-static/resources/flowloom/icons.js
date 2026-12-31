// SPDX-License-Identifier: GPL-2.0-only
// Hand-drawn service badges. The drawings and monograms are local UI cues,
// independent of the recognition rules and any vendor's icon archive.
(function (scope) {
  'use strict';

  const byName = new Map(), byId = new Map();
  const key = name => name.toLowerCase().replace(/\s/g, '');
  const path = (d, fill = 'fff') => '<path fill="#' + fill + '" d="' + d + '"/>';
  const dot = (x, y, r, fill = 'fff') =>
    '<circle cx="' + x + '" cy="' + y + '" r="' + r + '" fill="#' + fill + '"/>';
  const line = (d, width = 2, color = 'fff') =>
    '<path fill="none" stroke="#' + color + '" stroke-width="' + width + '" d="' + d + '"/>';
  const type = (text, size = 14, color = 'fff', y = 12) =>
    '<text x="12" y="' + y + '" fill="#' + color + '" text-anchor="middle" dy=".35em"' +
    ' font-family="Arial,Microsoft YaHei,sans-serif" font-weight="bold" font-size="' + size + '">' + text + '</text>';

  // Only compile-time constants enter the vector markup. Incoming service
  // records are exclusively used for lookups, never as SVG text or colors.
  function tile(id, bg, art) {
    const svg = '<svg viewBox="0 0 32 32" focusable="false"><rect width="32" height="32" rx="8" fill="#' + bg + '"/>' +
      '<g transform="translate(4 4)" stroke-linecap="round" stroke-linejoin="round">' + art + '</g></svg>';
    return { id, svg };
  }
  function add(id, name, bg, art) {
    const badge = tile(id, bg, art);
    byId.set(String(id), badge);
    byName.set(key(name), badge);
  }
  const generic = tile('generic', 'e5eaf3', path('M3 3h8v8H3zM13 3h8v8h-8zM3 13h8v8H3zM13 13h8v8h-8z', '697791'));

  const sky = 'edf5ff', ink = '1e2531', blue = '2670ef', red = 'f03c42', orange = 'ff710c';
  const sparkle = 'M12 0Q13 11 24 12Q13 13 12 24Q11 13 0 12Q11 11 12 0';
  const cloud = 'M6 20C-1 20-1 10 5 9C6 1 18 0 19 9C26 10 25 20 19 20Z';
  const mail = (color = 'fff') => line('M2 5H22V19H2ZM3 6L12 13 21 6', 2, color);
  const camera = path('M1 5H13Q16 5 16 8V19H5Q1 19 1 15ZM17 10L23 5V19L17 15Z');
  const music = path('M10 3L21 1V16A4 3.5 0 1 1 18 13V6L12 7V18A4 3.5 0 1 1 9 15V3Z');
  const note = 'M10 1H14Q14 6 20 7V11Q17 11 14 9V16A7 7 0 1 1 8 9V13A3 3 0 1 0 10 16Z';
  const tiktok = path(note.replace('M10 1', 'M9 2'), '29e4dd') +
    '<g transform="translate(1 0)">' + path(note, 'fa2958') + '</g>' +
    '<g transform="translate(0 -1)">' + path(note) + '</g>';
  const paw = dot(3, 9, 2.6) + dot(8, 4, 2.8) + dot(15, 4, 2.8) + dot(21, 9, 2.6) +
    path('M5 15Q12 3 19 15C24 21 19 24 12 22C4 24 0 21 5 15');
  const pin = path('M12 23Q3 13 3 9A9 9 0 0 1 21 9Q21 14 12 23Z');
  const apple = path('M13 7Q18 4 21 8C17 11 18 15 22 16Q18 25 14 22Q12 21 10 22C4 26-3 6 7 6Q10 6 13 7M12 6Q12 1 18 0Q17 5 12 6');
  const knot = [0, 60, 120, 180, 240, 300].map(a =>
    '<g transform="rotate(' + a + ' 12 12)">' + line('M8 14V7Q8 2 13 2Q17 2 18 6', 1.8) + '</g>').join('');

  add(1001, 'GitHub', ink, path('M3 5L3 1Q5 1 8 3Q12 2 16 3Q19 1 21 1L21 6C25 12 20 17 15 17Q16 18 16 22H8V20Q3 21 2 16Q4 16 5 18Q6 19 8 18L9 17C2 17-1 10 3 5'));
  add(1002, '飞书', sky, path('M0 7L12 10 21 1 14 15Z', '11cda9') +
    path('M3 12L12 15 24 5 17 19Q10 25 3 12', '267aff') + path('M5 15L12 15 18 11 12 18Z', '1253d2'));
  add(1003, '豆包', 'd5f1ff', path('M1 21V12C1-3 23-3 23 12V21Z', '342d42') +
    dot(12, 13, 8.5, 'ffe1c9') + path('M3 12Q6-3 19 6L21 13 14 7Q10 12 3 12', '342d42') +
    dot(8.5, 14, 1, ink) + dot(15.5, 14, 1, ink) + line('M10 17Q12 19 14 17', 1.2, 'd56a68'));
  add(1004, '谷歌', 'f6f7fb', line('M20 5A10 10 0 0 0 3 8', 4, red) + line('M3 8Q1 12 3 16', 4, 'f9bb06') +
    line('M3 16Q9 26 19 19', 4, '25ac57') + line('M19 19Q22 16 22 12H13', 4, '4285f4'));
  add(1005, 'Tailscale', ink, [3, 12, 21].map(y =>
    [3, 12, 21].map(x => dot(x, y, 3, y === 12 || (x === 12 && y === 21) ? 'fff' : '626971')).join('')).join(''));
  add(1006, '微软', 'f6f7fb', path('M1 1H11V11H1Z', 'f44c22') + path('M13 1H23V11H13Z', '7fc000') +
    path('M1 13H11V23H1Z', '01a4ef') + path('M13 13H23V23H13Z', 'ffb901'));
  add(1007, '苹果', ink, apple);
  add(1008, '百度', '2c5af5', paw + type('du', 8, '2c5af5', 17));
  add(1009, '阿里巴巴', orange, type('@', 22));
  add(1010, '淘宝', 'ff5d06', type('淘', 19));
  add(1011, '京东', 'ed182c', type('JD', 16));
  add(1012, '微信', '08be63', path('M4 16A10 8 0 1 1 19 9Q8 8 8 17L3 20Z') +
    dot(6, 8, 1.3, '08be63') + dot(13, 8, 1.3, '08be63') +
    path('M21 20L22 23 18 21A7.5 6 0 1 1 21 20') + dot(14, 15, 1, '08be63') + dot(19, 15, 1, '08be63'));
  add(1013, '腾讯QQ', sky, line('M5 21H19', 4, 'ffb41c') + path('M5 10C5-3 19-3 19 10Q26 21 20 17Q12 26 4 17Q-2 21 5 10', ink) +
    dot(12, 15, 5) + dot(9.5, 6, 1.3) + dot(14.5, 6, 1.3) + line('M9 9H15', 2, orange) + line('M5 11Q12 13 19 11M7 12V15', 2.5, red));
  add(1014, '腾讯视频', sky, path('M1 2Q1 0 4 1L23 11Q25 12 22 14L4 23Q1 24 1 21Z', '23b1ff') +
    path('M4 1L22 10Q24 12 21 14L5 21Z', '76d636') + path('M6 3L21 12 6 20Z', 'ff9814') + path('M9 8L16 12 9 16Z'));
  add(1015, '哔哩哔哩', 'fb7299', line('M5 1L9 5M19 1L15 5M5 6H19Q22 6 22 9V18Q22 21 19 21H5Q2 21 2 18V9Q2 6 5 6ZM7 11V14M17 11V14', 2.4) +
    line('M10 15Q11 17 12 15Q13 17 14 15', 1.4));
  add(1016, '抖音', '11121b', tiktok);
  add(1017, '快手', 'ff580c', dot(6, 5, 4.4) + dot(17, 5, 4.4) +
    line('M4 12H20V21H4ZM9 16H15', 3));
  add(1018, '网易云音乐', 'e7202c', line('M15 2C9 1 10 8 13 12C18 20 3 17 9 10C14 4 22 9 21 15A9.5 9.5 0 1 1 7 5', 2.3));
  add(1019, 'Spotify', '1ed760', line('M2 7Q13 3 22 9M4 12Q13 9 20 14M5 17Q13 15 18 19', 2.5, ink));
  add(1020, 'Netflix', '16151a', path('M5 1H10V22L5 23ZM14 1H19V23L14 22Z', 'b40920') + path('M5 1H10L19 23 14 22Z', 'fc1721'));
  add(1021, 'YouTube', 'f11925', path('M7 5L19 12 7 19Z'));
  add(1022, 'Discord', '5965ee', path('M1 18Q1 9 5 5L10 3 11 6H13L14 3 19 5Q23 9 23 18L17 21 16 18H8L7 21Z') +
    dot(8, 12.5, 2.2, '5965ee') + dot(16, 12.5, 2.2, '5965ee'));
  add(1023, 'Telegram', '37a9e8', path('M0 11L23 2 19 22 10 16 19 7 7 14Z'));
  add(1024, 'Slack', 'f6f7fb', line('M3 9H9M9 3h0', 5, '30bedc') + line('M15 3V9M21 9h0', 5, '23ad77') +
    line('M21 15H15M15 21h0', 5, 'f1b125') + line('M9 21V15M3 15h0', 5, 'df2064'));
  add(1025, 'Zoom', '267dff', camera);
  add(1026, 'Dropbox', '1464ff', path('M0 5L6 1 12 5 6 9ZM12 5L18 1 24 5 18 9ZM0 13L6 9 12 13 6 17ZM12 13L18 9 24 13 18 17ZM6 19L12 15 18 19 12 23Z'));
  add(1027, 'OneDrive', sky, dot(14, 10, 7, '1469ce') + dot(8, 13, 7, '208cf0') +
    path('M1 14L12 11Q23 6 24 15Q24 20 19 20H6Q1 20 1 14', '25b5f0') + path('M1 14L12 11 22 19Q21 20 18 20H6Q1 20 1 14', '177dce'));
  add(1028, 'AWS', '273548', type('aws', 13, 'fff', 9) + line('M2 16Q12 22 22 16M19 15H22V18', 1.8, 'ffb021'));
  add(1029, 'Cloudflare', 'fff5e5', dot(10, 12, 8, orange) + dot(19, 15, 5, 'ffae2a') +
    path('M0 13H15L13 20H0Z', orange) + line('M1 15H15', 1.3));
  add(1030, 'DockerHub', '147ef9', path('M0 12H17L20 6 21 10H25L21 14Q18 21 9 21Q0 21 0 12M2 8h3v3H2zM6 8h3v3H6zM10 8h3v3h-3zM14 8h3v3h-3zM6 4h3v3H6zM10 4h3v3h-3zM10 0h3v3h-3z'));
  add(1031, 'npm', 'cb3837', path('M2 2H22V22H17V7H13V22H2Z'));
  add(1032, 'PyPI', sky, path('M2 16Q0 7 4 7H12V6H6Q4 1 10 1H14Q18 1 18 5V11H9Q5 11 5 16Z', '3774a4') +
    path('M22 8Q24 17 20 17H12V18H18Q20 23 14 23H10Q6 23 6 19V13H15Q19 13 19 8Z', 'ffca2d') + dot(9, 3.5, 1) + dot(15, 20.5, 1));
  add(1033, 'HuggingFace', 'fff2d2', dot(12, 10, 10, 'ffcb32') + dot(8, 8, 1.5, ink) + dot(16, 8, 1.5, ink) +
    path('M7 12Q12 14 17 12Q12 20 7 12', ink) + dot(5, 18, 5, 'ffa32b') + dot(19, 18, 5, 'ffa32b'));
  add(1034, 'OpenAI', ink, knot);
  add(1035, 'Anthropic', 'f6e8dd', path('M0 21L7 3H11L18 21H14L13 17H5L4 21ZM6 14H12L9 7ZM13 3H17L24 21H20Z', ink));
  add(1036, 'Notion', 'f6f7fb', line('M3 3L20 2 22 5V21L5 22 2 19V3L5 6 22 5M5 6V22', 1.6, ink) + type('N', 15, ink, 13));
  add(1037, 'Figma', ink, dot(8, 4, 4, 'ff5135') + dot(16, 4, 4, 'ff8f75') + dot(8, 12, 4, 'a35bfc') +
    dot(16, 12, 4, '18c5fc') + dot(8, 20, 4, '02c98e'));
  add(1038, 'Canva', '009fbf', line('M16 9Q22 0 14 2Q4 5 4 16Q5 28 20 15', 3));
  add(1039, 'Steam', '17344f', path('M6 13L10 13 13 6 19 12 11 18Z') + dot(17, 7, 6.6) + dot(17, 7, 4.5, '17344f') +
    dot(17, 7, 3.1) + dot(9, 17, 5) + dot(9, 17, 3.5, '17344f') + line('M-1 13L9 17', 4));
  add(1040, 'Epic Games', ink, type('EPIC', 10, 'fff', 9) + path('M2 16H22L12 22Z'));
  add(1041, '暴雪战网', '132b52', [0, 120, 240].map(a =>
    '<g transform="rotate(' + a + ' 12 12)">' + line('M1 13Q0 7 10 9T23 5Q24 10 14 10', 1.8, '55cbff') + '</g>').join(''));
  add(1042, 'GitLab', 'fff1e9', path('M1 12L4 2 8 10H16L20 2 23 12 12 22Z', 'eb4827') +
    path('M1 12L8 10 12 22ZM23 12L16 10 12 22Z', 'ff9829'));
  add(1043, 'Bitbucket', blue, path('M1 3H23L20 21H4Z') + path('M8 9H16L15 15H9Z', blue));
  add(1044, '高德地图', sky, path('M1 3L23 10 3 22 8 12Z', '00be7d') + path('M1 3L8 12 23 10Z', '2679fc'));
  add(1045, '百度地图', '2a74f8', pin + dot(12, 9, 4, red));
  add(1046, '钉钉', '1980ff', path('M1 2L23 6 18 13H21L11 23 12 16 6 14 5 11 13 12 3 8Z'));
  add(1047, '支付宝', '147bff', type('支', 21));
  add(1048, '携程', '156eed', path('M1 16Q7 2 23 6Q9 10 1 16') + path('M1 16Q12 16 18 9Q15 22 1 16', 'ffcc32'));
  add(1049, '知乎', '0d68ff', type('知', 20));
  add(1050, '微博', 'fff4cf', path('M1 14C2 10 13 0 13 9Q19 7 18 12C28 18 12 26 4 21Q0 19 1 14', red) +
    dot(10, 16, 5.5) + dot(10, 16, 3, ink) + dot(9, 15, 1) + line('M16 2Q22 2 22 8M16 6Q18 6 18 8', 2.5, orange));
  add(1051, 'Claude', 'd66d4f', line('M1 12H23M2 7L22 17M6 3L18 21M12 1V23M17 2L7 22M21 6L3 18', 2.4));
  add(1052, 'ChatGPT', '08a47e', knot);
  add(1053, 'DeepSeek', sky, path('M1 12Q9 2 17 12Q21 12 18 4L22 6 24 4Q25 19 15 20Q5 21 1 12', '4278fa') +
    dot(6, 12, 1) + path('M5 15Q8 21 15 18Q11 18 5 15'));
  add(1054, 'Kimi', ink, line('M6 3V21M19 3L6 13M12 9L19 21', 3.7) + dot(20, 3, 2.5, '15c8ff'));
  add(1055, '千问', '704af6', line('M2 7L12 1 22 7V17L12 23 2 17ZM2 7L12 13 22 7M12 13V23', 1.8));
  add(1056, '谷歌地图', 'e9f8f1', path('M12 23Q2 12 3 8H21Q21 13 12 23', '15a561') +
    path('M3 9A9 9 0 0 1 18 2L6 16Z', red) + path('M6 16L18 2 21 8 9 20Z', 'f9be00') + dot(12, 9, 4, '2a83ff') + dot(12, 9, 2));
  add(1057, 'Gmail', 'f8f8fa', line('M3 20V5', 4, '4185f5') + line('M21 20V5', 4, '2baa63') +
    line('M3 5L12 12 21 5', 4, 'ea4336') + line('M21 5V8', 4, 'fbbc07'));
  add(1058, 'Google Drive', 'f5f7fa', path('M0 17L9 1H15L4 23Z', '13a468') + path('M4 23L0 17H24L20 23Z', '367af8') +
    path('M9 1H15L24 17 20 23Z', 'fdbb19'));
  add(1059, 'Google Play', 'f5f7fa', path('M3 1L22 12 3 23Z', '00bddc') + path('M3 1L16 8 12 12Z', '00b46d') +
    path('M16 8L22 12 16 16 12 12Z', 'f8b51b') + path('M3 23L12 12 16 16Z', red));
  add(1060, 'Google Meet', 'f5f7fa', path('M2 4H17V20H2Z', '23b269') + path('M17 9L23 5V19L17 15Z', '1a9656') +
    path('M2 4H10V20H2Z', '3888f6') + path('M2 4H10V9H2Z', 'ffbc00') + path('M6 8H13V16H6Z'));
  add(1061, '腾讯会议', '2576ff', path('M0 16L7 2 16 16H10L7 11 5 16Z') +
    path('M10 21L17 7 24 21H19L17 16 15 21Z', '8be5ff'));
  add(1062, '腾讯文档', blue, path('M4 1H15L21 7V23H4Z') + path('M15 1V7H21Z', '93c7ff') +
    line('M8 11H16M8 15H16M8 19H12', 1.6, blue));
  add(1063, 'QQ音乐', 'ffdf38', dot(12, 12, 11, '17ba70') + music);
  add(1064, 'QQ邮箱', 'ffaf0f', mail(ink) + dot(21, 5, 3, red));
  add(1065, '百度网盘', sky, line('M8 10Q2 7 2 15T12 18L15 14', 4, blue) +
    line('M16 13Q22 15 22 8T12 6L9 10', 4, red));
  add(1066, '阿里云盘', 'f0ebff', path(cloud, '7855ff') + dot(8, 13, 2.5, 'ffb142') + dot(16, 13, 2.5, '49dee4'));
  add(1067, '百度贴吧', blue, type('贴', 19));
  add(1068, '小红书', 'ff2842', type('小红书', 8));
  add(1069, '爱奇艺', '00ae2e', type('iQIYI', 10));
  add(1070, '优酷', sky, line('M6 4L19 12 6 20', 6, '13c1ff') + line('M10 4L21 11', 4, 'ff3771'));
  add(1071, '斗鱼', orange, path('M0 6L6 9Q14 2 23 12Q14 22 6 15L0 18Z') + dot(16, 11, 2, ink));
  add(1072, '虎牙', 'fec11b', path('M1 5L8 8H16L23 5 21 16 12 22 3 16Z', ink) +
    path('M5 10L10 13 6 14ZM19 10L14 13 18 14Z'));
  add(1073, 'WPS', 'f14239', line('M2 4L6 20 12 10 18 20 22 4Z', 2.8));
  add(1074, '金山文档', 'ef512e', path('M4 1H16L21 6V23H4Z') + type('W', 14, 'ef512e', 14));
  add(1075, 'Gitee', 'c6262b', line('M19 4H8Q3 4 3 9V17Q3 21 8 21H17Q21 21 21 17V11H11', 3.5));
  add(1076, 'Rust Crates', 'f1d7bf', dot(12, 12, 11, ink) + dot(12, 12, 9, 'f1d7bf') + type('R', 16, ink));
  add(1077, 'Go 模块代理', '00add8', type('Go', 16));
  add(1078, 'Maven Central', 'a62d46', type('m', 22) + line('M14 4L22 0', 2, 'ffb556'));
  add(1079, 'NuGet', '004c89', dot(3, 3, 2.5) + path('M6 6H18Q23 6 23 11V18Q23 23 18 23H11Q6 23 6 18Z') +
    dot(11, 11, 2, '004c89') + dot(17.5, 17.5, 3, '004c89'));
  add(1080, 'Stack Overflow', 'fff2e2', line('M3 16V22H21V16', 2, '768190') +
    line('M7 18H17M7 14L17 15M8 9L18 12M11 5L20 9M16 1L22 6', 2.3, 'f57e19'));
  add(1081, 'Debian', 'fff0f4', line('M14 22C0 17 2 2 13 2C24 2 23 16 13 15Q6 12 12 7', 2.1, 'ce1550'));
  add(1082, 'Ubuntu', 'e65421', dot(12, 12, 8) + dot(12, 12, 5, 'e65421') +
    [0, 120, 240].map(a => '<g transform="rotate(' + a + ' 12 12)">' + dot(2, 12, 4, 'e65421') + dot(2, 12, 2.5) + '</g>').join(''));
  add(1083, 'OpenWrt', '00a6ce', line('M2 7Q12-1 22 7M5 11Q12 5 19 11M8 15Q12 12 16 15', 2.6) + dot(12, 20, 2.5));
  add(1084, 'Arch Linux', 'eef7ff', path('M1 23L12 1 23 23 16 19Q12 8 8 19Z', '188bc4'));
  add(1085, '维基百科', 'eceff3', type('W', 21, ink));
  add(1086, 'Reddit', 'ff4d12', line('M12 10L15 2 21 4', 1.5) + dot(21, 4, 2) + dot(2, 13, 2.2) + dot(22, 13, 2.2) +
    path('M2 15A10 7 0 1 0 22 15A10 7 0 1 0 2 15') + dot(8, 14, 1.7, 'ff4d12') + dot(16, 14, 1.7, 'ff4d12') + line('M9 18Q12 20 15 18', 1, 'ff4d12'));
  add(1087, 'Twitch', '8e47ff', line('M2 2H22V15L17 20H12L7 23V20H2ZM10 7V12M16 7V12', 2.4));
  add(1088, 'Hulu', '162c2c', type('hulu', 12, '26ef85'));
  add(1089, 'Disney+', '143577', line('M1 9Q12-2 23 9', 1.8, '67dcff') + type('D+', 15, 'fff', 15));
  add(1090, 'Apple Music', 'f63d62', music);
  add(1091, 'App Store', '188bfd', line('M10 3L21 21M14 3L3 21M2 16H22', 3));
  add(1092, 'Apple TV', '14151a', '<g transform="translate(-1 5) scale(.55)">' + apple + '</g>' +
    '<g transform="translate(6 0)">' + type('tv', 13) + '</g>');
  add(1093, 'iCloud', sky, path(cloud, '319aff'));
  add(1094, 'Microsoft Teams', 'ecebff', dot(19, 7, 3.5, '777be5') + dot(12, 5, 4.5, '555ac0') +
    path('M8 11H23V16Q23 21 18 21H8Z', '777be5') + path('M0 8H15V22H0Z', '5053b5') +
    line('M4 12H11M7.5 12V19', 1.7));
  add(1095, 'Outlook', '147eda', mail() + path('M0 6H13V21H0Z', '0a4da8') +
    '<g transform="translate(-5.5 1.5)">' + type('O', 12) + '</g>');
  add(1096, 'Bing', sky, path('M5 0L11 4V16L5 20Z', '1484cc') +
    path('M13 8L21 12 21 17 9 24 5 20 16 14Z', '0dbba2'));
  add(1097, 'DuckDuckGo', 'ed5822', dot(12, 12, 10.5) + path('M5 9Q9 3 14 8L22 10 15 13H10Z', 'ffb71c') +
    dot(10, 8, 1, ink) + path('M7 15L16 19V15L7 19Z', '22b86f'));
  add(1098, 'PlayStation', '1746ad', path('M9 1Q22 3 19 11Q18 14 15 12V8Q15 6 13 6V22L9 21ZM7 13V16L4 17 7 18V20Q-7 18 7 13M15 16Q21 13 24 16Q25 19 15 21V19L21 17 15 18Z'));
  add(1099, 'Xbox', '14882f', path('M2 3Q12-2 23 21Q14 12 12 11Q8 13 1 21Q13-2 22 3Q11 12 2 3Z'));
  add(1100, '任天堂', 'e91928', line('M10 2H7Q2 2 2 7V17Q2 22 7 22H10Z') + dot(6, 8, 2) +
    path('M14 2H17Q22 2 22 7V17Q22 22 17 22H14Z') + dot(18, 15, 2, 'e91928'));
  add(1101, '地下城与勇士', '241b24', path('M1 11L10 2 7 8 17 0 14 8 23 5 18 18 11 23 13 17 2 20Z', 'e25a13') +
    path('M3 12L16 6 13 10 22 7 15 16 6 18Z', 'ffb72c') + line('M1 13L23 12', 9, '38232a') + type('DNF', 10.5, 'ffdf83'));
  add(1102, '英雄联盟', '092f41', dot(12, 12, 10, 'bd8b32') + dot(12, 12, 8.3, '135d72') +
    path('M5 2H14L12 4V18H18L20 16 18 22H5L7 20V4Z', 'ffda72'));
  add(1103, '三角洲行动', '192926', path('M0 21L12 0 24 21H19L12 9 5 21Z', '45ffb2') +
    path('M12 13L17 22H7Z', '9affd5'));
  add(1104, '原神', '436bad', path('M12 0L15 8 23 9 17 15 19 23 12 19 5 23 7 15 1 9 9 8Z', 'ffdb83') + path(sparkle));
  add(1105, '崩坏星穹铁道', '2b2659', dot(12, 12, 8, '7263c3') + path('M0 21L22 6 18 12 24 11Z', 'dbedff') +
    '<g transform="translate(11 0) scale(.5)">' + path(sparkle, 'ffe3a8') + '</g>');
  add(1106, 'Minecraft', '65462d', path('M0 4L12 0 24 4V18L12 24 0 18Z', 'a67146') +
    path('M12 8L24 4V18L12 24Z', '825130') + path('M0 4L12 0 24 4 12 10Z', '92d562') +
    path('M0 4L12 10V16L7 13V15L3 13V10L0 9ZM12 10L24 4V11L20 12V10L16 14 12 15Z', '62a941'));
  add(1107, '王者荣耀', '603a24', path('M1 5L8 10 12 2 16 10 23 5 20 18 12 23 4 18Z', 'ffc44d') +
    dot(12, 13, 5.5, '8a511c') + type('王', 9, 'fff1bd', 13));
  add(1108, '无畏契约', 'ff4655', path('M1 2L16 21H9L1 11ZM23 2V11L19 16H12Z'));
  add(1109, '阿里云', 'ff760d', line('M7 5H2V19H7M17 5H22V19H17M9 12H15', 3));
  add(1110, '腾讯云', sky, path(cloud, '2882ff') + line('M4 16Q10 23 18 7', 2.6, '84e4ff'));
  add(1111, '华为云', 'fff1f4', path(cloud, 'e32640') + path('M3 15L10 17 6 9 12 16 12 6 14 17 19 10 16 18Z'));
  add(1112, '火山引擎', blue, path('M0 19L11 1 15 7 7 19ZM9 19L16 9 24 19Z'));
  add(1113, '百度智能云', '2463eb', path(cloud) + type('du', 10, '2463eb', 13));
  add(1114, '阿里邮箱', orange, mail());
  add(1115, '网易邮箱', 'df2036', mail() + type('163', 7, 'fff', 16));
  add(1116, '天猫', 'ff164b', path('M1 2L8 7H16L23 2V20H1Z', ink) + dot(8, 13, 2) + dot(16, 13, 2));
  add(1117, '拼多多', 'e63339', path('M12 22L2 12C-4 3 6-2 12 5C18-2 28 3 22 12Z') + type('拼', 11, 'e63339', 11));
  add(1118, '美团', 'ffdd00', type('美', 19, ink));
  add(1119, '饿了么', '1395ef', type('e', 24, 'fff', 10) + line('M17 21H21'));
  add(1120, '12306', '2866be', line('M6 2H18L21 16H3ZM5 7H19M6 16L3 22M18 16L21 22M6 21H18') + dot(8, 12, 1.5) + dot(16, 12, 1.5));
  add(1121, 'Perplexity', '177e82', line('M2 7H22V19H18V1L6 11V23L12 18 18 23V11L6 1V19H2ZM12 1V23', 1.5));
  add(1122, 'Gemini', 'f1f0ff', path(sparkle, '6f68f5') + path('M0 12Q11 13 12 24L12 12Z', '479dff'));
  add(1123, 'WhatsApp', '18ba67', line('M3 22L4 17A10 10 0 1 1 8 20Z') +
    path('M7 6L10 6 11 10 9 11Q10 14 14 15L15 13 19 15C18 23 4 13 7 6'));
  add(1124, 'Signal', '3476ec', path('M3 22L4 17A9 9 0 1 1 8 20Z') +
    '<circle cx="12" cy="11.5" r="11.5" fill="none" stroke="#fff" stroke-dasharray="2 3"/>');
  add(1125, 'TikTok', '06070c', tiktok);
  add(1126, 'Grok', ink, line('M3 16A10 10 0 0 1 18 4M21 8A10 10 0 0 1 6 20', 2.5) + path('M1 23L13 8 23 1 14 14Z'));

  // Differentiate public resolvers from their providers' web services.
  add(2001, '腾讯云 DNSPod', '1867fc', type('DP', 15) + dot(22, 20, 2, '62ffe6'));
  add(2002, '阿里云公共 DNS', 'ef6706', line('M6 3H1V21H6M18 3H23V21H18') + type('DNS', 9));
  add(2003, 'Google Public DNS', sky, type('8.8', 14, blue) + line('M3 20H8', 2, red) +
    line('M10 20H14', 2, 'edac07') + line('M16 20H21', 2, '24ac56'));
  add(2004, 'Cloudflare DNS', 'ff8323', type('1.1', 15) + line('M4 20H20'));

  // These are firmware resource IDs, never FlowLoom IDs. A category, domain
  // or partial name is insufficient evidence to display a different logo.
  const webp = {
    1001:8087, 1002:1019, 1003:10028, 1004:8079, 1007:8112, 1008:8001,
    1010:4001, 1011:4002, 1012:1002, 1015:3014, 1016:3001, 1018:5001,
    1046:1006, 1047:1005, 1049:10005, 1050:1003, 1063:5002, 1066:7032,
    1067:8145, 1068:3010, 1069:3004, 1070:3024, 1071:3006, 1072:3008,
    1091:7002, 1096:8090, 1101:2109, 1104:2023, 1106:2015, 1107:2001,
    1117:4004, 1118:10035, 1119:10034, 1120:10018
  };
  const png = {
    1013:1001, 1014:3003, 1017:3009, 1020:3043, 1021:3049, 1022:10042,
    1039:2152, 1040:2203, 1041:2204, 1044:10101, 1048:10026, 1053:10049,
    1054:10054, 1055:10050, 1073:7055, 1086:10210, 1088:3141, 1090:5013,
    1102:2003, 1105:2129, 1108:2124, 1123:1014, 1125:3201
  };
  const failed = new Set();
  const bound = new WeakSet();
  const basename = /^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*\.(?:png|webp|ico|svg|jpg)$/i;

  function localUrl(options, path) {
    if (!path || typeof options.resource !== 'function') return '';
    let url;
    try { url = options.resource(path); } catch (_) { return ''; }
    // L.resource() constructs a path inside LuCI's static resource directory.
    if (typeof url !== 'string' || !/^\/?(?:[\w.-]+\/)*[\w.-]+$/.test(url) ||
        !(url === path || url.endsWith('/' + path)) ||
        /(^|\/)\.\.?(\/|$)/.test(url) || failed.has(url)) return '';
    return url;
  }

  function app(item, options) {
    item = item || {};
    const id = typeof item.id === 'number' || typeof item.id === 'string' ? String(item.id) : '';
    const name = typeof item.name === 'string' ? key(item.name) : '';
    // Do not let an unrelated name inherit a known numeric ID's logo.
    const named = name && name !== '#' + id;
    const badge = (id === '0' ? null : named ? byName.get(name) : byId.get(id)) || generic;
    let picture = '';
    if (options) {
      const files = options.files;
      const fileId = id || String(badge.id);
      const file = files && /^[1-9]\d*$/.test(fileId) &&
        Object.prototype.hasOwnProperty.call(files, fileId) && files[fileId];
      const custom = typeof file === 'string' && file.length <= 128 && basename.test(file) ?
        localUrl(options, 'flowloom/icons/' + file) : '';
      let firmware = '';
      if (options.firmware === true) {
        if (webp[badge.id]) firmware = localUrl(options, 'mwbehav/app/' + webp[badge.id] + '.webp');
        if (png[badge.id]) firmware = localUrl(options, 'mwbehav/icons/' + png[badge.id] + '.png');
      }
      const next = custom && firmware ? ' data-fl-next="' + firmware + '"' : '';
      if (custom || firmware) picture = '<img data-fl-img alt="" loading="lazy" decoding="async"' +
        next + ' src="' + (custom || firmware) + '">';
    }
    return '<span class="fl-app-icon" aria-hidden="true" data-fl-icon="' + badge.id + '">' +
      badge.svg + picture + '</span>';
  }

  // The SVG stays in the same grid cell during loading and after any error.
  // Remember missing local files only until the page reloads.
  function bind(root) {
    if (!root || typeof root.addEventListener !== 'function' || bound.has(root)) return;
    bound.add(root);
    root.addEventListener('error', event => {
      const image = event.target;
      if (!image || image.tagName !== 'IMG' || !image.hasAttribute('data-fl-img')) return;
      failed.add(image.getAttribute('src'));
      const next = image.getAttribute('data-fl-next');
      if (next && !failed.has(next)) {
        image.removeAttribute('data-fl-next');
        image.setAttribute('src', next);
      } else image.remove();
    }, true);
  }

  const icons = { app, bind };
  if (typeof module !== 'undefined' && module.exports) module.exports = icons;
  else scope.FlowLoomIcons = icons;
})(typeof window === 'undefined' ? null : window);
