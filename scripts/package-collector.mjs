// Build on the target macOS architecture; no network or .env is needed.
import { readFileSync, cpSync, mkdirSync, mkdtempSync, writeFileSync, rmSync, chmodSync, renameSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { execFileSync } from "node:child_process";
if(process.platform!=="darwin"||process.arch!=="arm64")throw new Error("当前打包目标为 macOS Apple Silicon");
const root=resolve(import.meta.dirname,"..");
const temp=mkdtempSync(join(tmpdir(),"design-lab-collector-"));
try{
 const app=join(temp,"设计调研采集助手.app","Contents");
 const resources=join(app,"Resources");
 mkdirSync(join(app,"MacOS"),{recursive:true});
 mkdirSync(join(resources,"scripts"),{recursive:true});
 mkdirSync(join(resources,"node_modules"),{recursive:true});
 cpSync(process.execPath,join(resources,"node"));
 for(const f of ["collector-assistant.mjs","playwright-research-worker.mjs","research-browser-agent.mjs","agent-runtime.mjs","personal-api-url.mjs","visual-asset-glossary.mjs"])cpSync(join(root,"scripts",f),join(resources,"scripts",f));
 cpSync(join(root,"node_modules","playwright-core"),join(resources,"node_modules","playwright-core"),{recursive:true});
 cpSync(join(root,"docs","visual-asset-reference","agent-reference-images"),join(resources,"docs","visual-asset-reference","agent-reference-images"),{recursive:true});
 writeFileSync(join(app,"Info.plist"),'<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><dict><key>CFBundleExecutable</key><string>collector</string><key>CFBundleIdentifier</key><string>com.designlab.collector</string><key>CFBundleName</key><string>设计调研采集助手</string><key>CFBundleIconFile</key><string>collector.icns</string><key>CFBundlePackageType</key><string>APPL</string><key>CFBundleShortVersionString</key><string>1.1</string><key>LSUIElement</key><true/><key>LSMinimumSystemVersion</key><string>13.0</string></dict></plist>');
 cpSync(join(root,"scripts","collector-native","menu-icon.png"),join(resources,"menu-icon.png"));
 const renderer=join(temp,"render-app-icon");
 execFileSync("/usr/bin/clang",["-fobjc-arc","-O2","-framework","AppKit",join(root,"scripts","collector-native","RenderAppIcon.m"),"-o",renderer],{stdio:"inherit"});
 const logo=join(temp,"app-icon-master.png");
 execFileSync(renderer,[join(root,"public","design-lab-brand.png"),logo]);
 const iconChunks=[];
 for(const [size,type] of [[16,"icp4"],[32,"icp5"],[64,"icp6"],[128,"ic07"],[256,"ic08"],[512,"ic09"],[1024,"ic10"]]){
  const png=join(temp,`collector-${size}.png`);
  execFileSync("/usr/bin/sips",["-s","format","png","-z",String(size),String(size),logo,"--out",png],{stdio:"pipe"});
  const image=readFileSync(png);
  const chunkHeader=Buffer.alloc(8);
  chunkHeader.write(type,0,"ascii");
  chunkHeader.writeUInt32BE(image.length+8,4);
  iconChunks.push(chunkHeader,image);
 }
 const iconHeader=Buffer.alloc(8);
 iconHeader.write("icns",0,"ascii");
 iconHeader.writeUInt32BE(8+iconChunks.reduce((total,chunk)=>total+chunk.length,0),4);
 writeFileSync(join(resources,"collector.icns"),Buffer.concat([iconHeader,...iconChunks]));
 const launcher=join(app,"MacOS","collector");
 execFileSync("/usr/bin/clang",["-fobjc-arc","-O2","-arch","arm64","-mmacosx-version-min=13.0","-framework","AppKit","-framework","Foundation",join(root,"scripts","collector-native","CollectorMenu.m"),"-o",launcher],{stdio:"inherit"});
 chmodSync(launcher,0o755);chmodSync(join(resources,"node"),0o755);
 const output=join(root,"public","downloads","design-lab-collector-macos-arm64.zip");
 mkdirSync(dirname(output),{recursive:true});
 const archive=output+".tmp";
 try {rmSync(archive,{force:true});execFileSync("/usr/bin/ditto",["-c","-k","--keepParent",dirname(app),archive]);renameSync(archive,output);} finally {rmSync(archive,{force:true});}
 console.log(output);
}finally{rmSync(temp,{recursive:true,force:true});}
