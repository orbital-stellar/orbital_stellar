/** Status codes for a receiver that fails the first `failures` requests. */
export function flaky(failures: number): () => 500 | 200 {
  let seen = 0;
  return () => (++seen <= failures ? 500 : 200);
}
