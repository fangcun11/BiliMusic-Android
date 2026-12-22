import { describe, it, expect } from 'vitest';
import {
  RootCanvas, Column, Row, Stack, Center, Grid, ScrollView, Spacer,
  Box, Text, Pressable,
} from '../src/ui/components.js';
import { layoutTree, measureNode } from '../src/ui/layout.js';

const env = { ui: { isPressed: () => false } };

function flat(node, out = []) {
  out.push(node);
  for (const c of node.children || []) flat(c, out);
  for (const c of node.content?.children || []) flat(c, out);
  return out;
}

describe('声明式布局引擎', () => {
  it('RootCanvas 直接使用虚拟屏逻辑分辨率作为根画布尺寸', () => {
    const root = RootCanvas({ children: [Column({ w: 'fill', h: 'fill' })] });
    for (const [w, h] of [[256, 512], [256, 544], [256, 576]]) {
      const laid = layoutTree(root, w, h, env);
      expect(laid.w).toBe(w);
      expect(laid.h).toBe(h);
      expect(laid.children[0]).toMatchObject({ x: 0, y: 0, w, h });
    }
  });

  it('Column / Row 支持 padding、gap、flex 与余数补前项，且不缩放', () => {
    const tree = RootCanvas({
      children: [Row({
        w: 'fill', h: 100, padding: 8, gap: 6,
        children: [
          Column({ flex: 1, children: [Box({ w: 'fill', h: 10 }), Spacer({ flex: 1 }), Box({ w: 'fill', h: 10 })] }),
          Column({ flex: 2, children: [Box({ w: 'fill', h: 10 })] }),
          Column({ flex: 1, children: [Box({ w: 'fill', h: 10 })] }),
        ],
      })],
    });
    const laid = layoutTree(tree, 256, 512, env);
    const row = laid.children[0];
    // 256 - 16 - 12 = 228；flex 1/2/1 -> 57/114/57
    expect(row.children.map((c) => [c.x, c.y, c.w, c.h])).toEqual([
      [8, 8, 57, 84],
      [71, 8, 114, 84],
      [191, 8, 57, 84],
    ]);
    // Spacer 吃掉纵向剩余空间（子节点坐标相对所属父容器）
    const firstCol = row.children[0];
    expect(firstCol.children[1]).toMatchObject({ x: 0, w: 57, h: 64 });
    expect(firstCol.children[2]).toMatchObject({ y: 74, h: 10 });
  });

  it('flex 余数分给前面的项，避免右侧溢出', () => {
    const tree = RootCanvas({
      children: [Row({
        w: 100, h: 20, gap: 1,
        children: [Box({ flex: 1, h: 10 }), Box({ flex: 1, h: 10 }), Box({ flex: 1, h: 10 })],
      })],
    });
    const row = layoutTree(tree, 256, 512, env).children[0];
    // 100 - 2 = 98 -> floor(98/3)=32，余 2 补前两项 -> 33,33,32
    expect(row.children.map((c) => c.w)).toEqual([33, 33, 32]);
    const last = row.children[2];
    expect(last.x + last.w).toBe(100);
  });

  it('Stack 支持 x/right/bottom/alignX/alignY/dx/dy 与 fill 尺寸', () => {
    const tree = RootCanvas({
      children: [Stack({
        w: 200, h: 100,
        children: [
          Box({ x: 10, y: 20, w: 30, h: 40 }),
          Box({ right: 5, bottom: 6, w: 20, h: 10 }),
          Box({ x: 12, right: 12, w: 'fill', h: 16, alignY: 'center' }),
          Text({ text: '中', align: 'center', alignX: 'center', alignY: 'center', dy: -4 }),
        ],
      })],
    });
    const stack = layoutTree(tree, 256, 512, env).children[0];
    expect(stack.children[0]).toMatchObject({ x: 10, y: 20, w: 30, h: 40 });
    expect(stack.children[1]).toMatchObject({ x: 175, y: 84, w: 20, h: 10 });
    expect(stack.children[2]).toMatchObject({ x: 12, y: 42, w: 176, h: 16 });
    const label = stack.children[3];
    expect(label.y).toBe(Math.floor((100 - label.h) / 2) - 4);
  });

  it('Grid 按列等分并分配余数，Center 居中子节点', () => {
    const tree = RootCanvas({
      children: [Column({
        w: 'fill', h: 'fill', padding: 8, gap: 6,
        children: [
          Grid({ w: 'fill', h: 101, columns: 2, gap: 4, padding: 8, children: [Box({ h: 'fill' }), Box({ h: 'fill' }), Box({ h: 'fill' }), Box({ h: 'fill' })] }),
          Center({ w: 'fill', flex: 1, children: [Box({ w: 40, h: 20 })] }),
        ],
      })],
    });
    const laid = layoutTree(tree, 256, 512, env);
    const col = laid.children[0];
    const grid = col.children[0];
    // Grid 子节点坐标相对 Grid 自身：padding 8 + gap 4，宽度 110；最后一行补余数
    expect(grid.children[0]).toMatchObject({ x: 8, y: 8, w: 110, h: 40 });
    expect(grid.children[1]).toMatchObject({ x: 122, y: 8, w: 110, h: 40 });
    expect(grid.children[2]).toMatchObject({ x: 8, y: 52, w: 110, h: 41 });
    expect(grid.children[3]).toMatchObject({ x: 122, y: 52, w: 110, h: 41 });
    const center = col.children[1];
    expect(center.x + center.children[0].x + 20).toBe(128);
  });

  it('ScrollView 记录内容高度并按 offset 保留局部内容坐标', () => {
    const rows = [0, 1, 2, 3].map((i) => Row({ w: 'fill', h: 38, children: [Text({ text: 'item' + i })] }));
    const tree = RootCanvas({
      children: [ScrollView({ w: 240, h: 100, padding: { l: 4, r: 4 }, gap: 2, children: rows })],
    });
    const scroll = layoutTree(tree, 256, 512, env).children[0];
    expect(scroll.w).toBe(240);
    expect(scroll.h).toBe(100);
    expect(scroll.content.w).toBe(232);
    expect(scroll.content.h).toBe(4 * 38 + 3 * 2);
    expect(scroll.content.children[1]).toMatchObject({ x: 0, y: 40, w: 232, h: 38 });
  });

  it('Pressable 子节点函数可读取 pressed 状态并重新布局', () => {
    const node = Pressable({
      id: 'btn', w: 80, h: 30,
      children: ({ pressed }) => Text({ text: pressed ? '按下' : '松开', size: 12 }),
    });
    const pressedEnv = { ui: { isPressed: (id) => id === 'btn' } };
    const normal = layoutTree(RootCanvas({ children: [node] }), 256, 512, env).children[0];
    const pressed = layoutTree(RootCanvas({ children: [node] }), 256, 512, pressedEnv).children[0];
    expect(normal.children[0].text).toBe('松开');
    expect(pressed.children[0].text).toBe('按下');
  });

  it('measureNode 在无固定高度时给出自然尺寸（设置面板式自适应高度）', () => {
    const panel = Pressable({
      w: 200, padding: 0,
      children: [Column({
        w: 'fill',
        children: [
          Stack({ w: 'fill', h: 36 }),
          Column({ w: 'fill', padding: { t: 2, b: 6 }, children: [Box({ w: 'fill', h: 32 }), Box({ w: 'fill', h: 1 }), Box({ w: 'fill', h: 32 })] }),
        ],
      })],
    });
    const m = measureNode(panel, 232, 512, env);
    expect(m.w).toBe(200);
    expect(m.h).toBe(36 + 2 + 32 + 1 + 32 + 6);
  });

  it('三档分辨率下同一页面无横向溢出，元素保持在根画布内', () => {
    const makePage = () => RootCanvas({
      background: { top: '#000', mid: '#000', bot: '#000' },
      children: [Column({
        w: 'fill', h: 'fill', padding: 8, gap: 6,
        children: [
          Row({ w: 'fill', h: 26, align: 'center', gap: 6, children: [Box({ w: 13, h: 13 }), Box({ w: 36, h: 22, align: undefined }), Spacer({ flex: 1 }), Box({ w: 60, h: 10 })] }),
          Column({ flex: 1, w: 'fill', gap: 6, children: [Row({ flex: 11, w: 'fill', gap: 6, children: [Box({ flex: 2, h: 'fill' }), Box({ flex: 1, h: 'fill' })] }), Row({ flex: 10, w: 'fill', gap: 6, children: [Box({ flex: 2, h: 'fill' }), Column({ flex: 1, gap: 6, children: [Box({ flex: 1 }), Box({ flex: 1 })] })] })] }),
          Box({ w: 'fill', h: 118 }),
        ],
      })],
    });
    for (const h of [512, 544, 576]) {
      const laid = layoutTree(makePage(), 256, h, env);
      const nodes = flat(laid);
      for (const n of nodes) {
        expect(n.x).toBeGreaterThanOrEqual(0);
        expect(n.y).toBeGreaterThanOrEqual(0);
        expect(n.x + n.w).toBeLessThanOrEqual(256);
        expect(n.y + n.h).toBeLessThanOrEqual(h);
      }
    }
  });
});