export const meanOf = (rows: Float32Array, count: number) => {
  const size = rows.length / count;
  const sum = new Float32Array(size);

  for (const [index, value] of rows.entries()) {
    sum[index % size] = (sum[index % size] ?? 0) + value;
  }
  const length = Math.hypot(...sum);

  return sum.map((value) => value / length);
};

export const similarity = (one: Float32Array, other: Float32Array) =>
  one.reduce((sum, value, index) => sum + value * (other[index] ?? 0), 0);
