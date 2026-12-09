#import <Cocoa/Cocoa.h>
#import <ApplicationServices/ApplicationServices.h>
#include <node_api.h>
#include <math.h>

static __weak NSView *guardView;
static id monitor;
static NSMutableArray *observers;
static bool enabled = false, locked = false, paused = false;
static NSPoint virtualPoint;
static CGPoint anchor;
static int lastError = 0;
static bool testActive = false;
static CGPoint testPointer;

static CGPoint Quartz(NSPoint point) {
  return CGPointMake(point.x, NSScreen.screens.firstObject.frame.size.height - point.y);
}
static CGPoint ScreenPoint(NSPoint point) {
  return Quartz([guardView.window convertPointToScreen:[guardView convertPoint:point toView:nil]]);
}
static CGPoint Pointer() {
  CGEventRef event = CGEventCreate(nullptr);
  CGPoint point = event ? CGEventGetLocation(event) : CGPointZero;
  if (event) CFRelease(event);
  return point;
}
static void Unlock() {
  if (!locked) return;
  CGAssociateMouseAndMouseCursorPosition(true); locked = false;
  if (guardView.window) CGWarpMouseCursorPosition(ScreenPoint(virtualPoint));
}
static bool Lock(NSPoint point) {
  NSRect bounds = guardView.bounds;
  virtualPoint = point;
  NSPoint edge = point;
  CGFloat distances[] = {point.x-NSMinX(bounds), NSMaxX(bounds)-point.x, point.y-NSMinY(bounds), NSMaxY(bounds)-point.y};
  int side = 0; for (int i=1; i<4; i++) if (distances[i] < distances[side]) side=i;
  if (side==0) edge.x=NSMinX(bounds)+8; else if(side==1) edge.x=NSMaxX(bounds)-8;
  else if(side==2) edge.y=NSMinY(bounds)+8; else edge.y=NSMaxY(bounds)-8;
  anchor=ScreenPoint(edge);
  lastError=CGAssociateMouseAndMouseCursorPosition(false);
  if(lastError!=kCGErrorSuccess) return false;
  locked=true; CGWarpMouseCursorPosition(anchor); [NSCursor.arrowCursor set]; return true;
}
static void Advance(CGFloat dx, CGFloat dy) { virtualPoint.x+=dx; virtualPoint.y-=dy; }
static NSEvent *Filter(NSEvent *event) {
  NSWindow *window=guardView.window;
  if(event.type==NSEventTypeKeyDown && event.keyCode==53 && locked) { Unlock(); enabled=false; return event; }
  if(!enabled || paused || !window || !NSApp.active || !window.keyWindow) { Unlock(); return event; }
  if(event.type==NSEventTypeKeyDown) return event;
  if(event.window!=window) { Unlock(); return event; }
  NSPoint point=[guardView convertPoint:event.locationInWindow fromView:nil];
  if(!locked) { if(!NSPointInRect(point, guardView.bounds) || !Lock(point)) return event; }
  else if(event.type==NSEventTypeMouseMoved || event.type==NSEventTypeLeftMouseDragged || event.type==NSEventTypeRightMouseDragged || event.type==NSEventTypeOtherMouseDragged) Advance(event.deltaX,event.deltaY);
  if(!NSPointInRect(virtualPoint,guardView.bounds)) { Unlock(); return nil; }
  [NSCursor.arrowCursor set];
  if(event.type==NSEventTypeScrollWheel) {
    CGEventRef copy=CGEventCreateCopy(event.CGEvent); CGEventSetLocation(copy,ScreenPoint(virtualPoint));
    NSEvent *updated=[NSEvent eventWithCGEvent:copy]; CFRelease(copy); return updated;
  }
  NSPoint local=[guardView convertPoint:virtualPoint toView:nil];
  const BOOL click=event.type==NSEventTypeLeftMouseDown || event.type==NSEventTypeLeftMouseUp || event.type==NSEventTypeRightMouseDown || event.type==NSEventTypeRightMouseUp || event.type==NSEventTypeOtherMouseDown || event.type==NSEventTypeOtherMouseUp;
  return [NSEvent mouseEventWithType:event.type location:local modifierFlags:event.modifierFlags timestamp:event.timestamp windowNumber:window.windowNumber context:nil eventNumber:0 clickCount:click?event.clickCount:0 pressure:0];
}
static void Install() {
  if(monitor) return;
  NSEventMask mask=NSEventMaskMouseMoved|NSEventMaskLeftMouseDown|NSEventMaskLeftMouseUp|NSEventMaskRightMouseDown|NSEventMaskRightMouseUp|NSEventMaskOtherMouseDown|NSEventMaskOtherMouseUp|NSEventMaskLeftMouseDragged|NSEventMaskRightMouseDragged|NSEventMaskOtherMouseDragged|NSEventMaskScrollWheel|NSEventMaskKeyDown;
  monitor=[NSEvent addLocalMonitorForEventsMatchingMask:mask handler:^NSEvent*(NSEvent *event){return Filter(event);}];
  observers=[NSMutableArray array];
  for(NSNotificationName name in @[NSApplicationDidResignActiveNotification,NSWindowDidResignKeyNotification,NSWindowWillCloseNotification,NSWindowWillMoveNotification,NSWindowDidResizeNotification]) {
    [observers addObject:[NSNotificationCenter.defaultCenter addObserverForName:name object:nil queue:nil usingBlock:^(NSNotification *note){ if(note.object==guardView.window || note.object==NSApp) Unlock(); }]];
  }
}
static napi_value Configure(napi_env env,napi_callback_info info) {
  size_t count=2; napi_value args[2]; napi_get_cb_info(env,info,&count,args,nullptr,nullptr);
  bool requested=false; void *data=nullptr; size_t length=0;
  if(count!=2 || napi_get_buffer_info(env,args[0],&data,&length)!=napi_ok || length!=sizeof(void*)) { napi_throw_type_error(env,nullptr,"Expected native window handle"); return nullptr; }
  napi_get_value_bool(env,args[1],&requested);
  Unlock(); guardView=(__bridge NSView *)*(void**)data; enabled=requested; paused=false; lastError=0;
  if(enabled) { guardView.window.acceptsMouseMovedEvents=YES; Install(); }
  napi_value result; napi_get_undefined(env,&result); return result;
}
static napi_value Pause(napi_env env,napi_callback_info info) {
  size_t count=1; napi_value args[1]; napi_get_cb_info(env,info,&count,args,nullptr,nullptr);
  bool value=true; if(count) napi_get_value_bool(env,args[0],&value); paused=value; if(paused) Unlock();
  napi_value result; napi_get_undefined(env,&result); return result;
}
static void Number(napi_env env,napi_value object,const char *name,double value) { napi_value number; napi_create_double(env,value,&number); napi_set_named_property(env,object,name,number); }
static void SetBool(napi_env env,napi_value object,const char *name,bool value) { napi_value boolean; napi_get_boolean(env,value,&boolean); napi_set_named_property(env,object,name,boolean); }
static napi_value Status(napi_env env,napi_callback_info info) {
  napi_value result; napi_create_object(env,&result); SetBool(env,result,"enabled",enabled); SetBool(env,result,"locked",locked);
  Number(env,result,"x",virtualPoint.x); Number(env,result,"y",NSHeight(guardView.bounds)-virtualPoint.y); Number(env,result,"error",lastError); return result;
}
static napi_value Probe(napi_env env,napi_callback_info info) {
  const CGPoint saved=Pointer(); const bool oldEnabled=enabled; const NSPoint point=NSMakePoint(NSMidX(guardView.bounds),NSMidY(guardView.bounds));
  bool success=guardView.window && Lock(point); CGPoint before=Pointer();
  Advance(12,8); CGPoint after=Pointer();
  const bool stationary=success && fabs(before.x-after.x)<0.1 && fabs(before.y-after.y)<0.1;
  Unlock(); CGWarpMouseCursorPosition(saved); enabled=oldEnabled;
  napi_value result; napi_create_object(env,&result); SetBool(env,result,"stationary",stationary); Number(env,result,"error",lastError); Number(env,result,"virtualDeltaX",virtualPoint.x-point.x); return result;
}
static void EndTest() { Unlock(); enabled=false; if(testActive) CGWarpMouseCursorPosition(testPointer); testActive=false; }
static napi_value TestClick(napi_env env,napi_callback_info info) {
  size_t count=2; napi_value args[2]; napi_get_cb_info(env,info,&count,args,nullptr,nullptr);
  double x=0,y=0; if(count!=2) return nullptr;
  napi_get_value_double(env,args[0],&x); napi_get_value_double(env,args[1],&y);
  testPointer=Pointer(); testActive=true; enabled=true; paused=false; Install();
  Lock(NSMakePoint(x,NSHeight(guardView.bounds)-y));
  NSPoint screen=NSMakePoint(anchor.x,NSScreen.screens.firstObject.frame.size.height-anchor.y);
  NSPoint location=[guardView.window convertPointFromScreen:screen];
  for(NSNumber *kind in @[@(NSEventTypeLeftMouseDown),@(NSEventTypeLeftMouseUp)]) {
    NSEvent *event=[NSEvent mouseEventWithType:(NSEventType)kind.unsignedIntegerValue location:location modifierFlags:0 timestamp:NSProcessInfo.processInfo.systemUptime windowNumber:guardView.window.windowNumber context:nil eventNumber:0 clickCount:1 pressure:0];
    [NSApp postEvent:event atStart:NO];
  }
  dispatch_after(dispatch_time(DISPATCH_TIME_NOW,3*NSEC_PER_SEC),dispatch_get_main_queue(),^{if(testActive) EndTest();});
  napi_value result; napi_get_undefined(env,&result); return result;
}
static napi_value TestEscape(napi_env env,napi_callback_info info) {
  [NSApp postEvent:[NSEvent keyEventWithType:NSEventTypeKeyDown location:NSZeroPoint modifierFlags:0 timestamp:NSProcessInfo.processInfo.systemUptime windowNumber:guardView.window.windowNumber context:nil characters:@"\033" charactersIgnoringModifiers:@"\033" isARepeat:NO keyCode:53] atStart:NO];
  napi_value result; napi_get_undefined(env,&result); return result;
}
static napi_value FinishTest(napi_env env,napi_callback_info info) { EndTest(); napi_value result; napi_get_undefined(env,&result); return result; }
static napi_value RequestScreenCaptureAccess(napi_env env,napi_callback_info info) {
  bool granted=CGPreflightScreenCaptureAccess() || CGRequestScreenCaptureAccess();
  napi_value result; napi_get_boolean(env,granted,&result); return result;
}
static void Cleanup(void*) {
  EndTest();
  if(monitor) [NSEvent removeMonitor:monitor]; monitor=nil;
  for(id observer in observers) [NSNotificationCenter.defaultCenter removeObserver:observer]; observers=nil; guardView=nil;
}
static napi_value Init(napi_env env,napi_value exports) {
  napi_property_descriptor properties[]={{"configure",nullptr,Configure,nullptr,nullptr,nullptr,napi_default,nullptr},{"pause",nullptr,Pause,nullptr,nullptr,nullptr,napi_default,nullptr},{"status",nullptr,Status,nullptr,nullptr,nullptr,napi_default,nullptr},{"probe",nullptr,Probe,nullptr,nullptr,nullptr,napi_default,nullptr}};
  napi_define_properties(env,exports,4,properties);
  napi_property_descriptor permission={"requestScreenCaptureAccess",nullptr,RequestScreenCaptureAccess,nullptr,nullptr,nullptr,napi_default,nullptr};
  napi_define_properties(env,exports,1,&permission);
  napi_property_descriptor tests[]={{"testClick",nullptr,TestClick,nullptr,nullptr,nullptr,napi_default,nullptr},{"testEscape",nullptr,TestEscape,nullptr,nullptr,nullptr,napi_default,nullptr},{"finishTest",nullptr,FinishTest,nullptr,nullptr,nullptr,napi_default,nullptr}};
  napi_define_properties(env,exports,3,tests); napi_add_env_cleanup_hook(env,Cleanup,nullptr); return exports;
}
NAPI_MODULE(cursor_privacy,Init)
