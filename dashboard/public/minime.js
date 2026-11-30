// 16×24 픽셀 미니미. 글자 하나가 한 픽셀이고 '.'은 투명입니다.
const base = {K:'#3b2a26', S:'#ffdcc3', s:'#f2b89c', E:'#2a1b16', C:'#ff9fb0', M:'#d9606a', G:'#26262e', W:'#ffffff'};

const sprites = {
  // 진솔: 정수리 삐침머리, 긴 갈색 머리, 체리·리본 무늬 분홍 누빔 우주복, 맨발
  jinjin: {
    colors:{H:'#4a2e22', h:'#7a5240', A:'#ffb3a7', a:'#f19189', P:'#e3404d', b:'#8e9cf0', Y:'#f6d36a', F:'#ffd2b8'},
    rows:[
      '......KK........',
      '.....KHHK.......',
      '...KKKHHKKKK....',
      '..KHHHHHHHHHHK..',
      '.KHHHhhHHHHHHHK.',
      '.KHHHHHHHHHHHHK.',
      'KHHHSHHHHHSHHHHK',
      'KHHSSSSSSSSSSHHK',
      'KHHSSESSSSESSHHK',
      'KHHSSESSSSESSHHK',
      'KHHSCSSMMSSCSHHK',
      'KHHKSSSSSSSSKHHK',
      'KHHHKAAAAAAKHHHK',
      'KHHKAbAPAAYAKHHK',
      'KHHKAAPAAAPAKHHK',
      'KHKAbAAAYAAAAKHK',
      'KKSKAAPAAbAPKSKK',
      '.KSKAAAAAAAAKSK.',
      '..KKAYAAPAAbKK..',
      '...KAAAAAAAAK...',
      '...KAAPKKAAAK...',
      '...KAAAKKAbAK...',
      '...KFFFKKFFFK...',
      '...KKKK..KKKK...',
    ],
  },
  // 진휘: 까만 바가지 머리, 통통한 볼, 파란 줄무늬 티
  jinhwi: {
    colors:{H:'#1d1b1f', h:'#4a4650', A:'#f7f3ea', D:'#4a6fb5', B:'#cfd6e6', F:'#ffffff'},
    rows:[
      '................',
      '................',
      '................',
      '....KKKKKKKK....',
      '..KKHHHHHHHHKK..',
      '.KHHHHhhHHHHHHK.',
      '.KHHHHHHHHHHHHK.',
      'KHHHHHHHHHHHHHHK',
      'KHHSSSSSSSSSSHHK',
      'KSSSESSSSSSESSSK',
      'KSSSESSSSSSESSSK',
      'KSCCSSSMMSSSCCSK',
      '.KSSSSSSSSSSSSK.',
      '..KKSSSSSSSSKK..',
      '...KKAAAAAAKK...',
      '..KAAAAAAAAAAK..',
      '.KDDDDDDDDDDDDK.',
      'KSKAAAAAAAAAAKSK',
      'KSKDDDDDDDDDDKSK',
      '.KKAAAAAAAAAAKK.',
      '...KBBBBBBBBK...',
      '...KBBBKKBBBK...',
      '...KFFFKKFFFK...',
      '...KKKK..KKKK...',
    ],
  },
  // 엄마: 어깨 아래로 내려오는 갈색 긴 머리, 옆으로 넘긴 앞머리, 회색 반집업 플리스, 연청 바지
  mom: {
    colors:{H:'#6a4332', h:'#9a6a52', A:'#e3e4ec', a:'#a5aee0', B:'#9fc3e8', F:'#3b3f4a'},
    rows:[
      '....KKKKKKKK....',
      '..KKHHHHHHHHKK..',
      '.KHHHhhHHHHHHHK.',
      '.KHHHHHHHHHHHHK.',
      'KHHHHHHHHHHHHHHK',
      'KHHHHHHHHHHSSHHK',
      'KHHSHHHHHSSSSHHK',
      'KHHSSSSSSSSSSHHK',
      'KHHSSESSSSESSHHK',
      'KHHSSESSSSESSHHK',
      'KHHSCSSMMSSCSHHK',
      'KHHKSSSSSSSSKHHK',
      'KHHHKAAaaAAKHHHK',
      'KHHKAAAaaAAAKHHK',
      'KHHKAAAAaAAAKHHK',
      'KHKAAAAAAAAAAKHK',
      'KKSKAAAAAAAAKSKK',
      '.KSKAAAAAAAAKSK.',
      '..KKAAAAAAAAKK..',
      '...KBBBBBBBBK...',
      '...KBBBKKBBBK...',
      '...KBBBKKBBBK...',
      '...KFFFKKFFFK...',
      '...KKKK..KKKK...',
    ],
  },
  // 아빠: 짧은 까만 머리와 내린 앞머리, 동그란 안경, 활짝 웃는 입, 회색 맨투맨
  dad: {
    colors:{G:'#4b4b57', L:'#e6f2ff', H:'#1f1c1c', h:'#45403f', A:'#9ea2aa', a:'#80848c', B:'#3d4456', F:'#ececec'},
    rows:[
      '....KKKKKKKK....',
      '..KKHHHHHHHHKK..',
      '.KHHHHhhHHHHHHK.',
      '.KHHHHHHHHHHHHK.',
      '.KHHHHHHHHHHHHK.',
      '.KHSHHHSHHHSHHK.',
      '.KSSSSSSSSSSSSK.',
      '.KSGGGSSSSGGGSK.',
      '.KGLELGGGGLELGK.',
      '.KGLELGSSGLELGK.',
      '.KSGGGSSSSGGGSK.',
      '.KSCSSMWWMSSCSK.',
      '..KKSSSSSSSSKK..',
      '..KAAAKSSKAAAK..',
      '.KAAAAAAAAAAAAK.',
      'KAAKAAAAAAAAKAAK',
      'KAAKAAAaaAAAKAAK',
      'KSSKAAAAaAAAKSSK',
      '.KKKAAAAAAAAKKK.',
      '...KBBBBBBBBK...',
      '...KBBBKKBBBK...',
      '...KBBBKKBBBK...',
      '...KFFFKKFFFK...',
      '...KKKK..KKKK...',
    ],
  },
};

const ns = 'http://www.w3.org/2000/svg';
export function minimeSprite(id, className = 'sprite') {
  const sprite = sprites[id];
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 16 24');
  svg.setAttribute('shape-rendering', 'crispEdges');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', className);
  if (!sprite) return svg;
  const colors = {...base, ...sprite.colors};
  sprite.rows.forEach((row, y) => {
    for (let x = 0; x < row.length;) {
      const key = row[x];
      let end = x + 1;
      while (row[end] === key) end++;
      if (colors[key]) {
        const rect = document.createElementNS(ns, 'rect');
        for (const [name, value] of Object.entries({x, y, width:end - x, height:1, fill:colors[key]})) rect.setAttribute(name, value);
        svg.append(rect);
      }
      x = end;
    }
  });
  return svg;
}
export const spriteRows = Object.fromEntries(Object.entries(sprites).map(([id, sprite]) => [id, sprite.rows]));
