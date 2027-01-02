import { createContext, use } from "react";

export const BottomStatusBarDockedContext = createContext(false);

export function useBottomStatusBarDocked(): boolean {
  return use(BottomStatusBarDockedContext);
}
