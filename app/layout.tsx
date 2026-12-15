import type { Metadata } from "next";
import { Inter, Geist_Mono } from "next/font/google";
import "./globals.css";

const interSans = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "设计调研与评审专家",
  description: "连接设计策略、方案评估与上线复盘的设计归因工作台。",
  icons: {
    icon: "/design-lab-brand.png",
    shortcut: "/design-lab-brand.png",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-CN">
      <body
        className={`${interSans.variable} ${geistMono.variable} antialiased`}
      >
        <script dangerouslySetInnerHTML={{__html:`try{if(["localhost","127.0.0.1","[::1]"].includes(location.hostname)){let id=localStorage.getItem("design-lab-device-id");if(!id){id="device:"+crypto.randomUUID();localStorage.setItem("design-lab-device-id",id)}document.cookie="design_lab_device="+id+"; Path=/; SameSite=Lax; Max-Age=31536000"}}catch{}`}} />
        {children}
      </body>
    </html>
  );
}
