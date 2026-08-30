import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { Space_Grotesk, JetBrains_Mono } from 'next/font/google';
import './globals.css';

/**
 * 档案风字体(与前台一致):
 * - --font-sans: Space Grotesk(西文/数字/品牌显示)
 * - --font-mono: JetBrains Mono(版本号/编号/域名等"技术数据")
 * 中文正文回退系统字体栈。next/font 构建期自托管。
 */
const spaceGrotesk = Space_Grotesk({
  subsets: ['latin'],
  variable: '--font-sans',
  display: 'swap',
});

const jetBrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  variable: '--font-mono',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'CnCopy Admin',
  description: '多站点中文软件分发平台 - 中央后台',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html
      lang="zh-CN"
      className={`${spaceGrotesk.variable} ${jetBrainsMono.variable}`}
    >
      <body className="min-h-screen bg-[var(--color-background)] text-[var(--color-foreground)] antialiased">
        {children}
      </body>
    </html>
  );
}
