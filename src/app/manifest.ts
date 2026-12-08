import type { MetadataRoute } from "next";

// "Add to Home Screen" support: opens full-screen like an app, navy splash + status bar.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "UFL Fantasy",
    short_name: "UFL Fantasy",
    description: "Redraft fantasy football for the United Football League",
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#0b1b33",
    theme_color: "#0b1b33",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
