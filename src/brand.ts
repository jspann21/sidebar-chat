export function brand(parent: HTMLElement) {
  const svg = parent.createSvg('svg', {attr: {viewBox: '0 0 24 24', 'aria-hidden': 'true', class: 'cg-brand'}});
  // A sidebar divider and two lines of text inside a speech bubble.
  svg.createSvg('path', {attr: {fill: 'currentColor', 'fill-rule': 'evenodd',
    d: 'M6 2H18Q22 2 22 6V15Q22 19 18 19H11L5 23V19Q2 18 2 15V6Q2 2 6 2ZM5 6H7V15H5ZM10 7H19V9H10ZM10 12H16V14H10Z'}});
}
