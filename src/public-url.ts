/** 与 Vite `base` 一致；子路径部署（如 GitHub Pages）下 public 资源须带 BASE_URL */
export function publicAsset(path: string): string {
  const base = import.meta.env.BASE_URL;
  const rel = path.startsWith("/") ? path.slice(1) : path;
  return `${base}${rel}`;
}
