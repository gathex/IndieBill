"use client";

import { useRef } from "react";
import { useServerInsertedHTML } from "next/navigation";

const THEME_INIT_SCRIPT = `(function(){try{var t=localStorage.getItem("theme");if(t!=="light"&&t!=="dark"){t=window.matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light"}document.documentElement.setAttribute("data-theme",t)}catch(e){}})()`;

/**
 * Injects the pre-hydration theme bootstrap script into the initial SSR HTML
 * without rendering a `<script>` element during client-side React renders.
 */
export function ThemeScript() {
  const isInsertedRef = useRef(false);

  useServerInsertedHTML(() => {
    if (isInsertedRef.current) return null;
    isInsertedRef.current = true;
    return <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />;
  });

  return null;
}
