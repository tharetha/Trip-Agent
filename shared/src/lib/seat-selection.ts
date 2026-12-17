export function toggleSeat(selected: number[], seat: number, taken: number[]) {
  if (taken.includes(seat)) return selected;
  if (selected.includes(seat)) return selected.filter((n) => n !== seat);
  if (selected.length >= 6) return selected;
  return [...selected, seat].sort((a, b) => a - b);
}
