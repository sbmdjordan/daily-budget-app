import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Daily Budget',
    short_name: 'Daily Budget',
    description:
      'Forward-looking envelope budget — know what you can spend on each category today.',
    start_url: '/budget',
    scope: '/',
    display: 'standalone',
    orientation: 'portrait',
    background_color: '#F7F3EA',
    theme_color: '#001026',
    icons: [
      {
        src: '/icon-192.png',
        sizes: '192x192',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: '/icon-512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: '/icon-maskable-512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      },
    ],
  };
}
