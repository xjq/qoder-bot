// 右键菜单的视口防溢出定位（Issue 142）：纯函数，不读取 DOM，便于单测直接验证。
// 默认把菜单左上角放在指针位置；右缘或下缘越界时优先向左/向上翻转，放不下时贴齐视口安全边距。
export function clampContextMenuPosition({ x, y, width, height, viewportWidth, viewportHeight, margin = 8 }) {
  const place = (start, size, viewport) => {
    const edge = viewport - margin;
    if (start + size <= edge) return Math.max(margin, start);
    return Math.max(margin, start - size >= margin ? start - size : edge - size);
  };
  return { left: place(x, width, viewportWidth), top: place(y, height, viewportHeight) };
}
