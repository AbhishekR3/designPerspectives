import { total } from "./total.js";

export function listOrders(prices: number[]): { total: number } {
  return { total: total(prices) };
}
