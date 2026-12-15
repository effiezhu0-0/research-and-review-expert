#import <AppKit/AppKit.h>
#import <Foundation/Foundation.h>

@interface CollectorMenu : NSObject <NSApplicationDelegate>
@property (strong) NSStatusItem *item;
@property (strong) NSMenuItem *status, *startItem, *stopItem, *dashboardItem, *browserItem;
@property (strong) NSTask *child;
@property (strong) NSPipe *input, *output;
@property (strong) NSMutableData *buffer;
@property (strong) NSURL *dashboardURL;
@property BOOL stopping, quitting;
@end

@implementation CollectorMenu
- (NSMenuItem *)add:(NSString *)title action:(SEL)action menu:(NSMenu *)menu {
    NSMenuItem *entry = [[NSMenuItem alloc] initWithTitle:title action:action keyEquivalent:@""];
    entry.target = self; [menu addItem:entry]; return entry;
}
- (void)update:(NSString *)title running:(BOOL)running {
    self.status.title = title; self.status.enabled = NO;
    self.startItem.enabled = self.child == nil && !self.quitting;
    self.stopItem.enabled = self.child != nil && !self.stopping && !self.quitting;
    self.dashboardItem.enabled = self.dashboardURL != nil;
    self.browserItem.enabled = running && !self.stopping;
}
- (void)applicationDidFinishLaunching:(NSNotification *)notification {
    [NSApp setActivationPolicy:NSApplicationActivationPolicyAccessory];
    self.item = [[NSStatusBar systemStatusBar] statusItemWithLength:NSSquareStatusItemLength];
    NSString *iconPath = [NSBundle.mainBundle pathForResource:@"menu-icon" ofType:@"png"];
    NSImage *icon = [[NSImage alloc] initWithContentsOfFile:iconPath];
    icon.size = NSMakeSize(18, 18);
    icon.template = YES; self.item.button.image = icon;
    if (!icon) self.item.button.title = @"采";
    self.item.button.toolTip = @"设计调研采集助手";
    NSMenu *menu = [NSMenu new]; menu.autoenablesItems = NO;
    NSMenuItem *heading = [[NSMenuItem alloc] initWithTitle:@"设计调研采集助手" action:nil keyEquivalent:@""];
    heading.enabled = NO; [menu addItem:heading];
    self.status = [[NSMenuItem alloc] initWithTitle:@"正在启动…" action:nil keyEquivalent:@""]; [menu addItem:self.status];
    [menu addItem:NSMenuItem.separatorItem];
    self.dashboardItem = [self add:@"打开看板" action:@selector(openDashboard:) menu:menu];
    self.browserItem = [self add:@"打开采集浏览器" action:@selector(openBrowser:) menu:menu];
    [self add:@"查看运行日志" action:@selector(openLog:) menu:menu];
    [menu addItem:NSMenuItem.separatorItem];
    self.startItem = [self add:@"启动采集助手" action:@selector(start:) menu:menu];
    self.stopItem = [self add:@"停止采集助手" action:@selector(stop:) menu:menu];
    [menu addItem:NSMenuItem.separatorItem];
    [self add:@"退出采集助手" action:@selector(quit:) menu:menu];
    self.item.menu = menu;
    [self start:nil];
}
- (void)receive:(NSData *)data {
    [self.buffer appendData:data];
    const char newline = '\n'; NSData *delimiter = [NSData dataWithBytes:&newline length:1];
    while (self.buffer.length) {
        NSRange end = [self.buffer rangeOfData:delimiter options:0 range:NSMakeRange(0,self.buffer.length)];
        if (end.location == NSNotFound) break;
        NSData *line = [self.buffer subdataWithRange:NSMakeRange(0,end.location)];
        [self.buffer replaceBytesInRange:NSMakeRange(0,end.location+1) withBytes:NULL length:0];
        id event = [NSJSONSerialization JSONObjectWithData:line options:0 error:NULL];
        if (![event isKindOfClass:NSDictionary.class]) continue;
        if ([event[@"dashboard"] isKindOfClass:NSString.class]) self.dashboardURL = [NSURL URLWithString:event[@"dashboard"]];
        if (self.stopping || self.quitting) continue;
        NSString *state = event[@"state"];
        if ([state isEqualToString:@"pairing"]) [self update:@"等待设备配对" running:NO];
        else if ([state isEqualToString:@"starting"]) [self update:@"正在启动采集服务…" running:NO];
        else if ([state isEqualToString:@"running"]) [self update:@"采集服务运行中" running:YES];
        else if ([state isEqualToString:@"error"]) [self update:event[@"message"] ?: @"服务异常" running:NO];
    }
    if (self.buffer.length > 65536) [self.buffer setLength:0];
}
- (void)start:(id)sender {
    if (self.child || self.quitting) return;
    NSURL *resources = NSBundle.mainBundle.resourceURL;
    NSTask *child = [NSTask new]; NSPipe *input = [NSPipe pipe], *output = [NSPipe pipe];
    child.executableURL = [resources URLByAppendingPathComponent:@"node"];
    child.arguments = @[[[resources URLByAppendingPathComponent:@"scripts/collector-assistant.mjs"] path],@"--menu-bar"];
    child.currentDirectoryURL = resources;
    child.standardInput = input; child.standardOutput = output; child.standardError = NSFileHandle.fileHandleWithNullDevice;
    self.child = child; self.input = input; self.output = output; self.buffer = [NSMutableData data]; self.stopping = NO;
    __weak CollectorMenu *weakSelf = self;
    __weak NSTask *weakChild = child;
    output.fileHandleForReading.readabilityHandler = ^(NSFileHandle *handle){
        NSData *data = handle.availableData;
        if (!data.length) { handle.readabilityHandler = nil; return; }
        dispatch_async(dispatch_get_main_queue(), ^{ CollectorMenu *owner = weakSelf; if(owner && owner.child == weakChild) [owner receive:data]; });
    };
    child.terminationHandler = ^(NSTask *task){
        dispatch_async(dispatch_get_main_queue(), ^{
            CollectorMenu *owner = weakSelf; if (!owner || owner.child != task) return;
            owner.output.fileHandleForReading.readabilityHandler = nil;
            owner.child = nil; owner.input = nil; owner.output = nil;
            BOOL stopped = owner.stopping; owner.stopping = NO;
            if(owner.quitting){[NSApp replyToApplicationShouldTerminate:YES];return;}
            [owner update:stopped?@"已停止":(task.terminationStatus==0?@"未运行":@"服务已停止，请查看日志") running:NO];
        });
    };
    NSError *error = nil;
    if (![child launchAndReturnError:&error]) {
        output.fileHandleForReading.readabilityHandler = nil;
        self.child = nil; self.input = nil; self.output = nil;
        [self update:@"启动失败" running:NO]; return;
    }
    [self update:@"正在启动…" running:NO];
}
- (void)stop:(id)sender {
    if (!self.child || self.stopping) return;
    self.stopping = YES; [self update:@"正在停止…" running:NO];
    if(self.child.running) [self.child terminate];
}
- (void)openDashboard:(id)sender { if(self.dashboardURL) [NSWorkspace.sharedWorkspace openURL:self.dashboardURL]; }
- (void)openBrowser:(id)sender {
    @try { [self.input.fileHandleForWriting writeData:[@"browser\n" dataUsingEncoding:NSUTF8StringEncoding]]; } @catch(NSException *exception) {}
}
- (void)openLog:(id)sender {
    NSString *path = [NSHomeDirectory() stringByAppendingPathComponent:@"Library/Application Support/Design Lab Collector/collector.log"];
    if ([NSFileManager.defaultManager fileExistsAtPath:path]) [NSWorkspace.sharedWorkspace openURL:[NSURL fileURLWithPath:path]];
    else [NSWorkspace.sharedWorkspace selectFile:nil inFileViewerRootedAtPath:path.stringByDeletingLastPathComponent];
}
- (void)quit:(id)sender { [NSApp terminate:nil]; }
- (NSApplicationTerminateReply)applicationShouldTerminate:(NSApplication *)sender {
    if (!self.child.running) return NSTerminateNow;
    self.quitting = YES; self.stopping = YES; [self.child terminate]; return NSTerminateLater;
}
@end
int main(int argc, const char *argv[]) {
    @autoreleasepool {
        NSApplication *app = NSApplication.sharedApplication;
        CollectorMenu *delegate = [CollectorMenu new];
        app.delegate = delegate; [app run];
    }
    return 0;
}
