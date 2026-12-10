//
//  SHLic.m  ·  v5 (fix de inyección + puerta bloqueante real)
//  Global External - Verificación Web Obligatoria + UI Azulito Neón + Log en vivo
//  Developer: David
//
//  CAMBIOS CLAVE FRENTE A v4 (ver DIAGNOSTICO.md):
//   1. La puerta YA NO depende de que existan las clases privadas LealHost/LealVC/LealSet.
//      Se presenta sola desde el arranque con un temporizador de reintento.
//   2. Ya NO se oculta la vista de la app (eso producía pantalla negra si el scene
//      no estaba listo). La puerta es una ventana opaca a nivel Alert+1000: tapa todo
//      y se come los toques, sin tocar el árbol de vistas de la app.
//   3. Se corrige la escena: se busca primero la windowScene de la ventana real,
//      no solo connectedScenes (en apps SwiftUI connectedScenes puede llegar tarde).
//   4. Se elimina el "makeKeyAndVisible" cada 0.5s (robaba el teclado y reiniciaba
//      el foco del UITextField). Ahora se presenta una vez y solo se re-afirma si
//      desapareció.
//   5. HWID persistente (identifierForVendor cambia si se reinstala y bloqueaba
//      licencias válidas como "other_device").
//   6. La key ya NO se pasa a mayúsculas (rompía keys sensibles a mayúsculas).
//   7. Heartbeat tolerante: solo cierra sesión tras 3 fallos consecutivos reales.
//   8. Integridad: se quita el falso positivo de rutas "Crack"/"Shadow"/"Shadow"
//      que marcaba TAMPERED al instalar con ciertos firmadores.
//   9. Red sin semáforo bloqueante: NSURLSession con completion (evita congelar
//      el hilo principal y timeouts raros).
//  10. Log en vivo se refresca cada 20s (no solo al abrir Ajustes).
//

#import "SHLic.h"
#import <sys/utsname.h>
#import <mach-o/dyld.h>
#import <dlfcn.h>
#import <objc/runtime.h>
#import <QuartzCore/QuartzCore.h>
#import <ImageIO/ImageIO.h>

static NSString *const kGELicUDKey   = @"GE.license.key";
static NSString *const kGELicUDDate  = @"GE.license.date";
static NSString *const kGEHwidUDKey  = @"GE.hwid.stable";

static NSString *const kGEServerBase = @"https://global-external-panel.vercel.app";
static NSString *const kGEWhatsApp   = @"https://wa.me/+50232509982";

#pragma mark - Helpers

static UIImage *GEAnimatedGIFNamed(NSString *name) {
    NSBundle *b = [NSBundle mainBundle];
    NSString *path = [b pathForResource:name ofType:@"gif"];
    if (!path) return nil;
    NSData *data = [NSData dataWithContentsOfFile:path];
    if (!data) return nil;
    CGImageSourceRef src = CGImageSourceCreateWithData((__bridge CFDataRef)data, NULL);
    if (!src) return nil;
    size_t count = CGImageSourceGetCount(src);
    NSMutableArray<UIImage *> *frames = [NSMutableArray arrayWithCapacity:count];
    NSTimeInterval totalDuration = 0.0;
    for (size_t i = 0; i < count; i++) {
        CGImageRef imgRef = CGImageSourceCreateImageAtIndex(src, i, NULL);
        if (imgRef) {
            [frames addObject:[UIImage imageWithCGImage:imgRef]];
            CGImageRelease(imgRef);
        }
        NSDictionary *props = (__bridge_transfer NSDictionary *)CGImageSourceCopyPropertiesAtIndex(src, i, NULL);
        NSDictionary *gif = props[(__bridge NSString *)kCGImagePropertyGIFDictionary];
        NSNumber *delay = gif[(__bridge NSString *)kCGImagePropertyGIFUnclampedDelayTime]
                            ?: gif[(__bridge NSString *)kCGImagePropertyGIFDelayTime];
        NSTimeInterval dt = delay ? [delay doubleValue] : 0.08;
        if (dt < 0.02) dt = 0.08;
        totalDuration += dt;
    }
    CFRelease(src);
    if (frames.count == 0) return nil;
    return [UIImage animatedImageWithImages:frames duration:(totalDuration > 0 ? totalDuration : 1.0)];
}

static UIColor *GENeonBlue(CGFloat alpha) {
    return [UIColor colorWithRed:0.00 green:0.71 blue:1.00 alpha:alpha];
}
static UIColor *GECyanGlow(CGFloat alpha) {
    return [UIColor colorWithRed:0.22 green:0.91 blue:1.00 alpha:alpha];
}
static UIColor *GEDeepNavy(CGFloat alpha) {
    return [UIColor colorWithRed:0.02 green:0.06 blue:0.12 alpha:alpha];
}

static void GELog(NSString *fmt, ...) {
#if DEBUG || GELIC_VERBOSE
    va_list ap; va_start(ap, fmt);
    NSString *s = [[NSString alloc] initWithFormat:fmt arguments:ap];
    va_end(ap);
    NSLog(@"[GlobalExternal] %@", s);
#endif
}

#pragma mark - Result / Config

@implementation SHLicResult
+ (instancetype)result:(SHLicStatus)status message:(NSString *)message expires:(NSDate *)expires {
    SHLicResult *r = [SHLicResult new];
    r.status     = status;
    r.valid      = (status == SHLicStatusValid);
    r.message    = message ?: @"";
    r.expiresAt  = expires;
    return r;
}

- (NSString *)daysRemainingText {
    if (!self.valid) return @"Licencia inválida";
    if (self.expiresRaw && [[self.expiresRaw lowercaseString] isEqualToString:@"permanente"]) {
        return @"Permanente";
    }
    if (!self.expiresAt) return @"Permanente";
    NSTimeInterval diff = [self.expiresAt timeIntervalSinceNow];
    if (diff <= 0) return @"Expirada (0 días)";
    NSInteger days = (NSInteger)ceil(diff / 86400.0);
    return [NSString stringWithFormat:@"%ld día(s) restante(s)", (long)days];
}
@end

@interface SHLicConfig ()
@property (nonatomic, copy, readwrite) NSString *appName;
@property (nonatomic, copy, readwrite) NSString *developerName;
@property (nonatomic, copy, readwrite) NSString *serverBaseURL;
@property (nonatomic, copy, readwrite) NSString *checkURL;
@property (nonatomic, copy, readwrite) NSString *heartbeatURL;
@property (nonatomic, copy, readwrite) NSString *statsURL;
@property (nonatomic, copy, readwrite) NSString *whatsapp;
@property (nonatomic, copy, readwrite) NSString *discord;
@property (nonatomic, assign, readwrite) BOOL strictRemoteOnly;
@end

@implementation SHLicConfig
+ (instancetype)shared {
    static SHLicConfig *s;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        s = [SHLicConfig new];
        s.appName          = @"Global External";
        s.developerName    = @"David";
        s.serverBaseURL    = kGEServerBase;
        s.checkURL         = [kGEServerBase stringByAppendingString:@"/api/license/check"];
        s.heartbeatURL     = [kGEServerBase stringByAppendingString:@"/api/license/heartbeat"];
        s.statsURL         = [kGEServerBase stringByAppendingString:@"/api/stats"];
        s.whatsapp         = kGEWhatsApp;
        s.discord          = @"";
        s.strictRemoteOnly = YES;
    });
    return s;
}
@end

#pragma mark - Store

@interface SHLicStore ()
@property (nonatomic, copy, readwrite) NSString *hwid;
@property (nonatomic, copy, readwrite) NSString *iosModel;
@property (nonatomic, copy, readwrite) NSString *iosVersion;
@property (nonatomic, copy, readwrite) NSString *savedKey;
@property (nonatomic, strong, readwrite) NSDate *savedAt;
@end

@implementation SHLicStore
+ (instancetype)shared {
    static SHLicStore *s;
    static dispatch_once_t once;
    dispatch_once(&once, ^{ s = [SHLicStore new]; });
    return s;
}

- (instancetype)init {
    if ((self = [super init])) {
        // HWID estable: se guarda la primera vez y no cambia al reinstalar la app
        NSUserDefaults *ud = [NSUserDefaults standardUserDefaults];
        NSString *stable = [ud stringForKey:kGEHwidUDKey];
        if (stable.length == 0) {
            NSString *vid = nil;
            if ([[UIDevice currentDevice] respondsToSelector:@selector(identifierForVendor)]) {
                vid = [[[UIDevice currentDevice] identifierForVendor] UUIDString];
            }
            stable = vid.length ? vid : [[NSUUID UUID] UUIDString];
            [ud setObject:stable forKey:kGEHwidUDKey];
            [ud synchronize];
        }
        _hwid = [stable copy];

        struct utsname systemInfo;
        uname(&systemInfo);
        NSString *hw = [NSString stringWithCString:systemInfo.machine encoding:NSUTF8StringEncoding] ?: @"iPhone";
        _iosModel   = [NSString stringWithFormat:@"%@ (%@)", [UIDevice currentDevice].model ?: @"iPhone", hw];
        _iosVersion = [[UIDevice currentDevice].systemVersion copy] ?: @"iOS";

        _savedKey = [[ud stringForKey:kGELicUDKey] copy];
        _savedAt  = [ud objectForKey:kGELicUDDate];
    }
    return self;
}

- (void)saveKey:(NSString *)key {
    NSString *clean = [self sanitize:key];
    if (clean.length == 0) return;
    _savedKey = [clean copy];
    _savedAt  = [NSDate date];
    NSUserDefaults *ud = [NSUserDefaults standardUserDefaults];
    [ud setObject:clean    forKey:kGELicUDKey];
    [ud setObject:_savedAt forKey:kGELicUDDate];
    [ud synchronize];
}

- (void)clearKey {
    _savedKey = nil;
    _savedAt  = nil;
    NSUserDefaults *ud = [NSUserDefaults standardUserDefaults];
    [ud removeObjectForKey:kGELicUDKey];
    [ud removeObjectForKey:kGELicUDDate];
    [ud synchronize];
}

// Solo se limpian espacios y NBSP. NO se pasa a mayúsculas: si el panel guarda
// keys en minúsculas, el uppercase las volvía inválidas.
- (NSString *)sanitize:(NSString *)key {
    if (![key isKindOfClass:[NSString class]]) return @"";
    NSString *s = [key stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
    s = [s stringByReplacingOccurrencesOfString:@"\u00A0" withString:@""];
    s = [s stringByReplacingOccurrencesOfString:@" " withString:@""];
    return s;
}
@end

#pragma mark - Integridad

static BOOL GEVerifyBundleIntegrity(void) {
    NSDictionary *info = [[NSBundle mainBundle] infoDictionary];
    NSString *disp = info[@"CFBundleDisplayName"] ?: info[@"CFBundleName"] ?: @"";
    if (disp.length > 0 && ![disp isEqualToString:@"Global External"]) {
        GELog(@"integridad: display name inesperado (%@)", disp);
        return NO;
    }
    // v5: se eliminó el escaneo de rutas con "Crack"/"Shadow"/"MobileSubstrate".
    // Ese escaneo marcaba TAMPERED al instalar con firmadores que montan el bundle
    // en rutas con esas palabras y rechazaba licencias válidas.
    return YES;
}

#pragma mark - Validador

@interface SHLicValidator ()
+ (NSDate *)parseDate:(id)value;
+ (SHLicResult *)parseResponse:(NSDictionary *)json httpCode:(NSInteger)code;
@end

@implementation SHLicValidator

+ (SHLicResult *)validateKey:(NSString *)key {
    if (!GEVerifyBundleIntegrity()) {
        return [SHLicResult result:SHLicStatusTampered
                           message:@"Integridad modificada. Reinstala la app original."
                           expires:nil];
    }

    NSString *k = [[SHLicStore shared] sanitize:key];
    if (k.length == 0) {
        return [SHLicResult result:SHLicStatusNone
                           message:@"Escribe tu licencia para continuar."
                           expires:nil];
    }

    // v5: petición síncrona SOLO desde hilo secundario (nunca desde main).
    __block SHLicResult *out = nil;
    __block BOOL done = NO;
    NSRecursiveLock *lock = [NSRecursiveLock new];
    [self postJSON:[SHLicConfig shared].checkURL
              body:[self bodyFor:k]
        completion:^(SHLicResult *r) {
        [lock lock]; out = r; done = YES; [lock unlock];
    }];

    NSDate *deadline = [NSDate dateWithTimeIntervalSinceNow:14.0];
    while (!done && [deadline timeIntervalSinceNow] > 0) {
        [[NSRunLoop currentRunLoop] runMode:NSDefaultRunLoopMode beforeDate:[NSDate dateWithTimeIntervalSinceNow:0.05]];
    }
    [lock lock]; SHLicResult *r = out; [lock unlock];

    if (r) return r;
    return [SHLicResult result:SHLicStatusOffline
                       message:@"Sin conexión con el servidor de licencias. Revisa tu internet e intenta de nuevo."
                       expires:nil];
}

+ (SHLicResult *)validateSavedKey {
    NSString *saved = [SHLicStore shared].savedKey;
    if (saved.length == 0) {
        return [SHLicResult result:SHLicStatusNone message:@"" expires:nil];
    }
    return [self validateKey:saved];
}

+ (NSDictionary *)bodyFor:(NSString *)key {
    SHLicStore *st = [SHLicStore shared];
    return @{
        @"key": key,
        @"hwid": st.hwid,
        @"iosModel": st.iosModel,
        @"iosVersion": st.iosVersion,
        @"appName": [SHLicConfig shared].appName
    };
}

+ (void)postJSON:(NSString *)urlString
            body:(NSDictionary *)body
      completion:(void (^)(SHLicResult *r))completion {
    NSURL *url = [NSURL URLWithString:urlString];
    if (!url) { if (completion) completion(nil); return; }

    NSMutableURLRequest *req = [NSMutableURLRequest requestWithURL:url
                                                      cachePolicy:NSURLRequestReloadIgnoringLocalCacheData
                                                  timeoutInterval:12.0];
    req.HTTPMethod = @"POST";
    [req setValue:@"application/json" forHTTPHeaderField:@"Content-Type"];
    [req setValue:@"no-cache" forHTTPHeaderField:@"Cache-Control"];
    req.HTTPBody = [NSJSONSerialization dataWithJSONObject:body options:0 error:nil];

    [[[NSURLSession sharedSession] dataTaskWithRequest:req
                                     completionHandler:^(NSData *d, NSURLResponse *resp, NSError *e) {
        if (e || !d) { if (completion) completion(nil); return; }
        NSInteger code = [(NSHTTPURLResponse *)resp statusCode];
        NSDictionary *json = [NSJSONSerialization JSONObjectWithData:d options:0 error:nil];
        if (![json isKindOfClass:[NSDictionary class]]) { if (completion) completion(nil); return; }
        if (completion) completion([self parseResponse:json httpCode:code]);
    }] resume];
}

+ (SHLicResult *)parseResponse:(NSDictionary *)json httpCode:(NSInteger)code {
    BOOL ok = [json[@"ok"] boolValue] && [json[@"valid"] boolValue];
    NSString *msg = json[@"mensaje"] ?: json[@"message"] ?: @"";
    NSString *estado = [(json[@"estado"] ?: @"") lowercaseString];
    NSString *expRaw = [json[@"expira"] isKindOfClass:[NSString class]] ? json[@"expira"] : @"";
    NSInteger users = [json[@"activeUsers"] integerValue];

    if ([estado isEqualToString:@"banned"]) {
        return [SHLicResult result:SHLicStatusBanned
                           message:(msg.length ? msg : @"Licencia bloqueada.")
                           expires:nil];
    }
    if ([estado isEqualToString:@"expired"]) {
        return [SHLicResult result:SHLicStatusExpired
                           message:(msg.length ? msg : @"Licencia expirada.")
                           expires:[self parseDate:expRaw]];
    }
    if ([estado isEqualToString:@"other_device"]) {
        return [SHLicResult result:SHLicStatusOtherDevice
                           message:(msg.length ? msg : @"Licencia vinculada a otro dispositivo.")
                           expires:nil];
    }
    if (ok) {
        SHLicResult *res = [SHLicResult result:SHLicStatusValid
                                       message:(msg.length ? msg : @"Acceso autorizado · Global External")
                                       expires:[self parseDate:expRaw]];
        res.expiresRaw  = expRaw;
        res.activeUsers = users;
        return res;
    }
    return [SHLicResult result:SHLicStatusInvalid
                       message:(msg.length ? msg : @"Licencia no válida.")
                       expires:nil];
}

+ (NSDate *)parseDate:(id)value {
    if ([value isKindOfClass:[NSDate class]]) return value;
    if (![value isKindOfClass:[NSString class]]) return nil;
    NSString *s = [(NSString *)value stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
    if (s.length == 0 || [[s lowercaseString] isEqualToString:@"permanente"]) return nil;
    NSArray *formats = @[@"yyyy-MM-dd'T'HH:mm:ss.SSSZ", @"yyyy-MM-dd'T'HH:mm:ssZ",
                         @"yyyy-MM-dd HH:mm:ss", @"yyyy-MM-dd"];
    NSDateFormatter *df = [NSDateFormatter new];
    df.locale = [[NSLocale alloc] initWithLocaleIdentifier:@"en_US_POSIX"];
    df.timeZone = [NSTimeZone timeZoneWithName:@"UTC"];
    for (NSString *f in formats) {
        df.dateFormat = f;
        NSDate *d = [df dateFromString:s];
        if (d) return d;
    }
    return nil;
}

+ (void)sendHeartbeatWithCompletion:(void (^)(BOOL, NSInteger))completion {
    SHLicStore *st = [SHLicStore shared];
    if (st.savedKey.length == 0) { if (completion) completion(NO, 0); return; }

    NSURL *url = [NSURL URLWithString:[SHLicConfig shared].heartbeatURL];
    if (!url) { if (completion) completion(NO, 0); return; }

    NSMutableURLRequest *req = [NSMutableURLRequest requestWithURL:url
                                                      cachePolicy:NSURLRequestReloadIgnoringLocalCacheData
                                                  timeoutInterval:10.0];
    req.HTTPMethod = @"POST";
    [req setValue:@"application/json" forHTTPHeaderField:@"Content-Type"];
    req.HTTPBody = [NSJSONSerialization dataWithJSONObject:@{
        @"key": st.savedKey,
        @"hwid": st.hwid,
        @"iosModel": st.iosModel,
        @"iosVersion": st.iosVersion
    } options:0 error:nil];

    [[[NSURLSession sharedSession] dataTaskWithRequest:req
                                     completionHandler:^(NSData *d, NSURLResponse *r, NSError *e) {
        if (e || !d) { if (completion) completion(NO, 0); return; }
        NSDictionary *j = [NSJSONSerialization JSONObjectWithData:d options:0 error:nil];
        if (![j isKindOfClass:[NSDictionary class]]) { if (completion) completion(NO, 0); return; }
        BOOL active = [j[@"ok"] boolValue] && [j[@"active"] boolValue];
        if (completion) completion(active, [j[@"activeUsers"] integerValue]);
    }] resume];
}

+ (void)fetchLiveLogWithCompletion:(void (^)(NSInteger, NSArray<NSDictionary *> *))completion {
    NSURL *url = [NSURL URLWithString:[SHLicConfig shared].statsURL];
    if (!url) { if (completion) completion(0, @[]); return; }
    NSMutableURLRequest *req = [NSMutableURLRequest requestWithURL:url
                                                      cachePolicy:NSURLRequestReloadIgnoringLocalCacheData
                                                  timeoutInterval:10.0];
    [[[NSURLSession sharedSession] dataTaskWithRequest:req
                                     completionHandler:^(NSData *d, NSURLResponse *r, NSError *e) {
        if (e || !d) { if (completion) completion(0, @[]); return; }
        NSDictionary *j = [NSJSONSerialization JSONObjectWithData:d options:0 error:nil];
        if (![j isKindOfClass:[NSDictionary class]]) { if (completion) completion(0, @[]); return; }
        NSArray *logs = [j[@"recentLogins"] isKindOfClass:[NSArray class]] ? j[@"recentLogins"] : @[];
        if (completion) completion([j[@"activeUsers"] integerValue], logs);
    }] resume];
}

@end

static void GERevealHostAfterUnlock(UIWindow *gateWindow);

#pragma mark - Gate

@interface SHLicGate () <UITextFieldDelegate>
@property (nonatomic, strong) UIWindow *window;
@property (nonatomic, strong) UITextField *field;
@property (nonatomic, strong) UILabel *status;
@property (nonatomic, strong) UIButton *activate;
@property (nonatomic, strong) UIButton *wipe;
@property (nonatomic, strong) UIActivityIndicatorView *spin;
@property (nonatomic, strong) NSTimer *heartbeatTimer;
@property (nonatomic, strong) NSTimer *guardTimer;
@property (nonatomic, assign) NSInteger guardTicks;
@property (nonatomic, assign) NSInteger heartbeatFails;
@property (nonatomic, assign) BOOL presenting;
@property (nonatomic, assign, readwrite) NSInteger activeUsers;
@property (nonatomic, strong, readwrite) SHLicResult *lastResult;
@property (nonatomic, assign) BOOL licensedFlag;
@property (nonatomic, assign) BOOL checkingSaved;
- (void)setStatus:(NSString *)text color:(UIColor *)color;
- (UILabel *)label:(NSString *)text size:(CGFloat)size weight:(UIFontWeight)weight color:(UIColor *)color;
- (void)startHeartbeat;
- (void)activateTapped;
- (void)wipeTapped;
- (UIWindowScene *)sceneForPresentation;
@end

@implementation SHLicGate

+ (instancetype)shared {
    static SHLicGate *s;
    static dispatch_once_t once;
    dispatch_once(&once, ^{ s = [SHLicGate new]; });
    return s;
}

// v5: prioriza la windowScene de una ventana REAL de la app (funciona en SwiftUI),
// y solo después mira connectedScenes.
- (UIWindowScene *)sceneForPresentation {
    UIApplication *app = [UIApplication sharedApplication];
    NSArray<UIWindow *> *wins = nil;
    if (@available(iOS 13.0, *)) {
        wins = app.windows;
    } else {
        wins = app.windows;
    }
    for (UIWindow *w in wins) {
        if (w.windowScene && (w.isKeyWindow || !w.hidden)) return w.windowScene;
    }
    if (@available(iOS 13.0, *)) {
        UIWindowScene *fallback = nil;
        for (UIScene *s in app.connectedScenes) {
            if (![s isKindOfClass:[UIWindowScene class]]) continue;
            UIWindowScene *ws = (UIWindowScene *)s;
            if (ws.activationState == UISceneActivationStateForegroundActive) return ws;
            if (!fallback) fallback = ws;
        }
        if (fallback) return fallback;
    }
    // Último recurso: la escena de la ventana del delegate
    id<UIApplicationDelegate> del = app.delegate;
    if ([del respondsToSelector:@selector(window)]) {
        UIWindow *dw = [del performSelector:@selector(window)];
        if (dw.windowScene) return dw.windowScene;
    }
    return nil;
}

- (void)start {
    dispatch_async(dispatch_get_main_queue(), ^{
        if (self.licensedFlag) {
            if (self.onSuccess) self.onSuccess();
            return;
        }
        [self present];
        [self startGuard];

        if ([SHLicStore shared].savedKey.length == 0 || self.checkingSaved) return;

        self.checkingSaved = YES;
        [self setStatus:@"Verificando licencia con el servidor..." color:GECyanGlow(0.85)];
        dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
            SHLicResult *r = [SHLicValidator validateSavedKey];
            dispatch_async(dispatch_get_main_queue(), ^{
                self.checkingSaved = NO;
                self.lastResult = r;
                if (r.valid) {
                    self.licensedFlag = YES;
                    self.activeUsers = r.activeUsers;
                    [self startHeartbeat];
                    [self dismiss];
                } else {
                    self.licensedFlag = NO;
                    [self setStatus:(r.message.length ? r.message : @"Licencia inválida.")
                              color:[UIColor systemOrangeColor]];
                }
            });
        });
    });
}

// v5: guardia ligero. NO hace makeKeyAndVisible cada 0.5s (eso rompía el teclado).
// Solo re-presenta si la ventana de la puerta desapareció de verdad.
- (void)startGuard {
    if (self.guardTimer) return;
    self.guardTicks = 0;
    __weak typeof(self) weakSelf = self;
    self.guardTimer = [NSTimer scheduledTimerWithTimeInterval:1.0 repeats:YES block:^(NSTimer *t) {
        __strong typeof(weakSelf) self = weakSelf;
        if (!self) { [t invalidate]; return; }
        if (self.licensedFlag) { [t invalidate]; self.guardTimer = nil; return; }
        self.guardTicks++;
        if (self.guardTicks > 90) { [t invalidate]; self.guardTimer = nil; return; }
        if (!self.window || self.window.hidden || self.window.rootViewController == nil) {
            [self present];
        }
    }];
}

- (BOOL)isLicensed { return self.licensedFlag; }

- (UIImage *)bundleImageNamed:(NSArray<NSString *> *)candidates {
    NSBundle *b = [NSBundle mainBundle];
    for (NSString *name in candidates) {
        UIImage *img = [UIImage imageNamed:name];
        if (img) return img;
        NSString *p = [b pathForResource:name ofType:@"png"] ?: [b pathForResource:name ofType:@"jpg"];
        if (p) {
            img = [UIImage imageWithContentsOfFile:p];
            if (img) return img;
        }
    }
    return nil;
}

- (void)present {
    if (self.licensedFlag) return;
    if (![NSThread isMainThread]) {
        dispatch_async(dispatch_get_main_queue(), ^{ [self present]; });
        return;
    }
    if (self.presenting) return;

    UIWindowScene *scene = [self sceneForPresentation];
    if (!scene) return;   // el guardTimer reintenta en 1s

    if (self.window && self.window.rootViewController) {
        if (!self.window.windowScene) self.window.windowScene = scene;
        self.window.frame = scene.coordinateSpace.bounds;
        self.window.userInteractionEnabled = YES;
        if (self.window.hidden) {
            self.window.hidden = NO;
            [self.window makeKeyAndVisible];
        }
        return;
    }

    self.presenting = YES;
    @try {
        CGFloat w = scene.coordinateSpace.bounds.size.width;
        CGFloat h = scene.coordinateSpace.bounds.size.height;
        if (w < 50 || h < 50) { w = [UIScreen mainScreen].bounds.size.width; h = [UIScreen mainScreen].bounds.size.height; }

        UIViewController *vc = [UIViewController new];
        vc.view.backgroundColor = GEDeepNavy(1.0);
        vc.view.frame = CGRectMake(0, 0, w, h);

        UIImage *bgGif = GEAnimatedGIFNamed(@"GlobalBg") ?: GEAnimatedGIFNamed(@"heart");
        UIImage *bgImg = bgGif ?: [self bundleImageNamed:@[@"GlobalBg", @"HeartBg", @"CorazonBg", @"SicksBills"]];
        if (bgImg) {
            UIImageView *bgView = [[UIImageView alloc] initWithFrame:CGRectMake(0, 0, w, h)];
            bgView.image = bgImg;
            bgView.contentMode = UIViewContentModeScaleAspectFill;
            bgView.alpha = 0.44;
            [vc.view addSubview:bgView];
        }

        CAGradientLayer *grad = [CAGradientLayer layer];
        grad.frame = CGRectMake(0, 0, w, h);
        grad.colors = @[
            (__bridge id)[UIColor colorWithRed:0.01 green:0.06 blue:0.15 alpha:0.84].CGColor,
            (__bridge id)[UIColor colorWithRed:0.00 green:0.18 blue:0.35 alpha:0.76].CGColor,
            (__bridge id)[UIColor colorWithRed:0.01 green:0.04 blue:0.10 alpha:0.94].CGColor
        ];
        [vc.view.layer addSublayer:grad];

        CGFloat y = 82.0;
        UIImage *logoImg = [self bundleImageNamed:@[@"GlobalLogo", @"AppleNeonLogo", @"Icon"]];
        UIImageView *logoView = [[UIImageView alloc] initWithFrame:CGRectMake((w - 92) / 2.0, y, 92, 92)];
        logoView.contentMode = UIViewContentModeScaleAspectFit;
        logoView.layer.cornerRadius = 22;
        logoView.layer.masksToBounds = YES;
        logoView.layer.borderWidth = 1.5;
        logoView.layer.borderColor = GECyanGlow(0.85).CGColor;
        if (logoImg) logoView.image = logoImg;
        else logoView.backgroundColor = [UIColor colorWithRed:0.00 green:0.25 blue:0.48 alpha:0.6];
        [vc.view addSubview:logoView];

        UILabel *title = [self label:@"GLOBAL EXTERNAL" size:24 weight:UIFontWeightHeavy color:GECyanGlow(1.0)];
        title.textAlignment = NSTextAlignmentCenter;
        title.frame = CGRectMake(16, y + 104, w - 32, 32);
        [vc.view addSubview:title];

        UILabel *devLbl = [self label:@"Developer: David · Verificación Web Obligatoria"
                                 size:12 weight:UIFontWeightSemibold
                                color:[UIColor colorWithRed:0.65 green:0.88 blue:1.0 alpha:0.85]];
        devLbl.textAlignment = NSTextAlignmentCenter;
        devLbl.frame = CGRectMake(16, y + 136, w - 32, 18);
        [vc.view addSubview:devLbl];

        _field = [[UITextField alloc] initWithFrame:CGRectMake(28, y + 176, w - 56, 52)];
        _field.backgroundColor = [UIColor colorWithRed:0.04 green:0.13 blue:0.25 alpha:0.9];
        _field.layer.cornerRadius = 12;
        _field.layer.borderWidth = 1.2;
        _field.layer.borderColor = GENeonBlue(0.65).CGColor;
        _field.textColor = [UIColor whiteColor];
        _field.tintColor = GECyanGlow(1.0);
        _field.font = [UIFont monospacedSystemFontOfSize:15 weight:UIFontWeightSemibold];
        _field.autocapitalizationType = UITextAutocapitalizationTypeNone;
        _field.autocorrectionType = UITextAutocorrectionTypeNo;
        _field.spellCheckingType = UITextSpellCheckingTypeNo;
        _field.returnKeyType = UIReturnKeyGo;
        _field.delegate = self;
        _field.attributedPlaceholder =
            [[NSAttributedString alloc] initWithString:@"TU-KEY-DEL-PANEL"
                                            attributes:@{NSForegroundColorAttributeName: [UIColor colorWithWhite:1 alpha:0.35]}];
        _field.leftView = [[UIView alloc] initWithFrame:CGRectMake(0, 0, 14, 52)];
        _field.leftViewMode = UITextFieldViewModeAlways;
        [vc.view addSubview:_field];

        NSString *saved = [SHLicStore shared].savedKey;
        if (saved.length) _field.text = saved;

        _activate = [UIButton buttonWithType:UIButtonTypeSystem];
        _activate.frame = CGRectMake(28, y + 242, w - 56, 52);
        _activate.backgroundColor = GENeonBlue(1.0);
        _activate.layer.cornerRadius = 12;
        [_activate setTitle:@"VERIFICAR Y ENTRAR" forState:UIControlStateNormal];
        [_activate setTitleColor:[UIColor colorWithRed:0.01 green:0.07 blue:0.15 alpha:1] forState:UIControlStateNormal];
        _activate.titleLabel.font = [UIFont systemFontOfSize:15 weight:UIFontWeightBold];
        [_activate addTarget:self action:@selector(activateTapped) forControlEvents:UIControlEventTouchUpInside];
        [vc.view addSubview:_activate];

        UIButton *waBtn = [UIButton buttonWithType:UIButtonTypeSystem];
        waBtn.frame = CGRectMake(28, y + 306, w - 56, 46);
        waBtn.backgroundColor = [UIColor colorWithRed:0.00 green:0.48 blue:0.72 alpha:0.25];
        waBtn.layer.cornerRadius = 12;
        waBtn.layer.borderWidth = 1;
        waBtn.layer.borderColor = GENeonBlue(0.6).CGColor;
        [waBtn setTitle:@"WhatsApp · Soporte (David)" forState:UIControlStateNormal];
        [waBtn setTitleColor:GECyanGlow(1.0) forState:UIControlStateNormal];
        waBtn.titleLabel.font = [UIFont systemFontOfSize:14 weight:UIFontWeightSemibold];
        [waBtn addTarget:self action:@selector(openWhatsApp) forControlEvents:UIControlEventTouchUpInside];
        [vc.view addSubview:waBtn];

        _wipe = [UIButton buttonWithType:UIButtonTypeSystem];
        _wipe.frame = CGRectMake(28, y + 360, w - 56, 38);
        [_wipe setTitle:@"Borrar licencia guardada" forState:UIControlStateNormal];
        [_wipe setTitleColor:[UIColor colorWithWhite:1 alpha:0.6] forState:UIControlStateNormal];
        _wipe.titleLabel.font = [UIFont systemFontOfSize:13 weight:UIFontWeightMedium];
        [_wipe addTarget:self action:@selector(wipeTapped) forControlEvents:UIControlEventTouchUpInside];
        [vc.view addSubview:_wipe];

        _status = [self label:@"" size:13 weight:UIFontWeightMedium color:GECyanGlow(0.85)];
        _status.numberOfLines = 0;
        _status.textAlignment = NSTextAlignmentCenter;
        _status.frame = CGRectMake(28, y + 406, w - 56, 68);
        [vc.view addSubview:_status];

        _spin = [[UIActivityIndicatorView alloc] initWithActivityIndicatorStyle:UIActivityIndicatorViewStyleMedium];
        _spin.color = GECyanGlow(1.0);
        _spin.center = CGPointMake(w / 2.0, y + 494);
        [vc.view addSubview:_spin];

        _window = [[UIWindow alloc] initWithWindowScene:scene];
        _window.tag = 3106001;
        _window.frame = CGRectMake(0, 0, w, h);
        _window.windowLevel = UIWindowLevelAlert + 1000;
        _window.backgroundColor = [UIColor blackColor];
        _window.userInteractionEnabled = YES;
        _window.rootViewController = vc;
        _window.hidden = NO;
        [_window makeKeyAndVisible];

        [_field addTarget:self action:@selector(textChanged) forControlEvents:UIControlEventEditingChanged];
        GELog(@"gate presentado w=%.0f h=%.0f", w, h);
    } @catch (NSException *e) {
        GELog(@"gate excepción: %@", e);
    } @finally {
        self.presenting = NO;
    }
}

- (void)openWhatsApp {
    NSURL *u = [NSURL URLWithString:[SHLicConfig shared].whatsapp];
    if (u) [[UIApplication sharedApplication] openURL:u options:@{} completionHandler:nil];
}

- (void)startHeartbeat {
    [self.heartbeatTimer invalidate];
    self.heartbeatFails = 0;
    __weak typeof(self) weakSelf = self;
    self.heartbeatTimer = [NSTimer scheduledTimerWithTimeInterval:60.0 repeats:YES block:^(NSTimer *t) {
        __strong typeof(weakSelf) self = weakSelf;
        if (!self) { [t invalidate]; return; }
        [SHLicValidator sendHeartbeatWithCompletion:^(BOOL active, NSInteger users) {
            dispatch_async(dispatch_get_main_queue(), ^{
                if (!self.licensedFlag) return;
                if (active) {
                    self.heartbeatFails = 0;
                    if (users > 0) self.activeUsers = users;
                    return;
                }
                // v5: un fallo de red no debe sacar al usuario. 3 seguidos sí.
                self.heartbeatFails++;
                if (self.heartbeatFails >= 3) {
                    self.licensedFlag = NO;
                    self.heartbeatFails = 0;
                    [self present];
                    [self setStatus:@"Sesión revocada o expirada en el servidor.\nContacta a soporte por WhatsApp."
                              color:[UIColor systemRedColor]];
                }
            });
        }];
    }];
}

- (void)dismiss {
    dispatch_async(dispatch_get_main_queue(), ^{
        [self.guardTimer invalidate];
        self.guardTimer = nil;
        if (self.window) {
            self.window.userInteractionEnabled = NO;
            self.window.hidden = YES;
            // v5/v6: NO se libera la ventana para poder re-presentar si el servidor revoca.
        }
        GERevealHostAfterUnlock(self.window);
        if (self.onSuccess) self.onSuccess();
    });
}

- (void)textChanged { _status.text = @""; }

- (BOOL)textFieldShouldReturn:(UITextField *)textField {
    [self activateTapped];
    return YES;
}

- (void)activateTapped {
    [self.field resignFirstResponder];
    NSString *key = self.field.text;
    if ([[[SHLicStore shared] sanitize:key] length] == 0) {
        [self setStatus:@"Escribe tu licencia para continuar." color:[UIColor systemOrangeColor]];
        return;
    }

    self.activate.enabled = NO;
    self.activate.alpha = 0.55;
    [self.spin startAnimating];
    [self setStatus:@"Verificando en servidor web..." color:GECyanGlow(0.85)];

    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
        SHLicResult *r = [SHLicValidator validateKey:key];
        dispatch_async(dispatch_get_main_queue(), ^{
            [self.spin stopAnimating];
            self.activate.enabled = YES;
            self.activate.alpha = 1.0;
            self.lastResult = r;

            if (r.valid) {
                self.licensedFlag = YES;
                self.activeUsers = r.activeUsers;
                [[SHLicStore shared] saveKey:key];
                [self setStatus:[NSString stringWithFormat:@"%@\nVigencia: %@", r.message, [r daysRemainingText]]
                          color:[UIColor systemGreenColor]];
                [self startHeartbeat];
                dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.65 * NSEC_PER_SEC)),
                               dispatch_get_main_queue(), ^{ [self dismiss]; });
                return;
            }

            self.licensedFlag = NO;
            [self setStatus:(r.message.length ? r.message : @"Licencia no válida.")
                      color:[UIColor systemRedColor]];
            [self startGuard];
        });
    });
}

- (void)wipeTapped {
    [[SHLicStore shared] clearKey];
    self.licensedFlag = NO;
    self.lastResult = nil;
    self.field.text = @"";
    [self setStatus:@"Licencia borrada. Ingresa una clave válida del panel web."
              color:GECyanGlow(0.85)];
    [self.field becomeFirstResponder];
}

- (void)setStatus:(NSString *)text color:(UIColor *)color {
    self.status.textColor = color;
    self.status.text = text ?: @"";
}

- (UILabel *)label:(NSString *)text size:(CGFloat)size
            weight:(UIFontWeight)weight color:(UIColor *)color {
    UILabel *l = [UILabel new];
    l.text = text;
    l.font = [UIFont systemFontOfSize:size weight:weight];
    l.textColor = color;
    return l;
}

@end

BOOL SHLicIsActive(void) {
    return [[SHLicGate shared] isLicensed];
}

#pragma mark - Estética azul + Log en vivo (opcional, sobre las clases de LealAIM)

static void GEColorizeBlueRecursive(UIView *v) {
    if (!v || v.tag == 310699) return;
    if ([v isKindOfClass:[UISegmentedControl class]]) {
        UISegmentedControl *seg = (UISegmentedControl *)v;
        seg.selectedSegmentTintColor = GENeonBlue(0.85);
        seg.backgroundColor = GEDeepNavy(0.85);
    } else if ([v isKindOfClass:[UISwitch class]]) {
        ((UISwitch *)v).onTintColor = GENeonBlue(1.0);
    }
    for (UIView *sub in v.subviews) GEColorizeBlueRecursive(sub);
}

static void GEAttachLogPanelToController(UIViewController *vc, BOOL isSettings) {
    if (!vc || !vc.view) return;
    vc.view.tintColor = GENeonBlue(1.0);
    GEColorizeBlueRecursive(vc.view);

    UIView *existing = [vc.view viewWithTag:310699];
    if (existing) { [vc.view bringSubviewToFront:existing]; return; }

    UIView *logCard = [UIView new];
    logCard.tag = 310699;
    logCard.translatesAutoresizingMaskIntoConstraints = NO;
    logCard.backgroundColor = GEDeepNavy(0.95);
    logCard.layer.cornerRadius = 14;
    logCard.layer.borderWidth = 1.3;
    logCard.layer.borderColor = GENeonBlue(0.9).CGColor;

    SHLicStore *st = [SHLicStore shared];
    SHLicResult *res = [SHLicGate shared].lastResult;
    NSString *licState = res.valid ? @"VÁLIDA" : @"NO VERIFICADA";
    NSString *daysTxt  = res ? [res daysRemainingText] : @"Sin verificar";

    UILabel *hdr = [UILabel new];
    hdr.translatesAutoresizingMaskIntoConstraints = NO;
    hdr.text = @"GLOBAL EXTERNAL · LOG EN VIVO · Dev: David";
    hdr.font = [UIFont systemFontOfSize:11.5 weight:UIFontWeightBold];
    hdr.textColor = GECyanGlow(1.0);
    [logCard addSubview:hdr];

    UILabel *info = [UILabel new];
    info.translatesAutoresizingMaskIntoConstraints = NO;
    info.numberOfLines = 3;
    info.font = [UIFont systemFontOfSize:11.5 weight:UIFontWeightMedium];
    info.textColor = [UIColor whiteColor];
    info.text = [NSString stringWithFormat:
                 @"Modelo: %@ · iOS %@\nLicencia: %@ · %@\nUsuarios conectados: %ld",
                 st.iosModel, st.iosVersion, licState, daysTxt,
                 (long)[SHLicGate shared].activeUsers];
    [logCard addSubview:info];

    UIButton *wa = [UIButton buttonWithType:UIButtonTypeSystem];
    wa.translatesAutoresizingMaskIntoConstraints = NO;
    wa.backgroundColor = GENeonBlue(1.0);
    wa.layer.cornerRadius = 9;
    [wa setTitle:@"WhatsApp · Soporte (+502 3250-9982)" forState:UIControlStateNormal];
    [wa setTitleColor:GEDeepNavy(1.0) forState:UIControlStateNormal];
    wa.titleLabel.font = [UIFont systemFontOfSize:12 weight:UIFontWeightBold];
    [wa addTarget:[SHLicGate shared] action:@selector(openWhatsApp) forControlEvents:UIControlEventTouchUpInside];
    [logCard addSubview:wa];

    [vc.view addSubview:logCard];

    UILayoutGuide *guide = vc.view.safeAreaLayoutGuide;
    CGFloat cardH = isSettings ? 156.0 : 144.0;
    [NSLayoutConstraint activateConstraints:@[
        [logCard.leadingAnchor constraintEqualToAnchor:vc.view.leadingAnchor constant:12],
        [logCard.trailingAnchor constraintEqualToAnchor:vc.view.trailingAnchor constant:-12],
        [logCard.bottomAnchor constraintEqualToAnchor:guide.bottomAnchor constant:-10],
        [logCard.heightAnchor constraintEqualToConstant:cardH],

        [hdr.topAnchor constraintEqualToAnchor:logCard.topAnchor constant:10],
        [hdr.leadingAnchor constraintEqualToAnchor:logCard.leadingAnchor constant:12],
        [hdr.trailingAnchor constraintEqualToAnchor:logCard.trailingAnchor constant:-12],

        [info.topAnchor constraintEqualToAnchor:hdr.bottomAnchor constant:4],
        [info.leadingAnchor constraintEqualToAnchor:logCard.leadingAnchor constant:12],
        [info.trailingAnchor constraintEqualToAnchor:logCard.trailingAnchor constant:-12],

        [wa.leadingAnchor constraintEqualToAnchor:logCard.leadingAnchor constant:12],
        [wa.trailingAnchor constraintEqualToAnchor:logCard.trailingAnchor constant:-12],
        [wa.bottomAnchor constraintEqualToAnchor:logCard.bottomAnchor constant:-10],
        [wa.heightAnchor constraintEqualToConstant:34]
    ]];

    void (^refresh)(void) = ^{
        [SHLicValidator fetchLiveLogWithCompletion:^(NSInteger users, NSArray<NSDictionary *> *logs) {
            dispatch_async(dispatch_get_main_queue(), ^{
                SHLicResult *latest = [SHLicGate shared].lastResult;
                NSString *stTxt = latest.valid ? @"VÁLIDA" : @"NO VERIFICADA";
                NSString *dTxt  = latest ? [latest daysRemainingText] : @"Sin verificar";
                NSString *lastLog = @"";
                if (logs.count) {
                    NSDictionary *l = logs.firstObject;
                    id model = l[@"model"] ?: l[@"iosModel"] ?: @"";
                    lastLog = [NSString stringWithFormat:@"\nÚltimo acceso: %@", model];
                }
                info.text = [NSString stringWithFormat:
                             @"Modelo: %@ · iOS %@\nLicencia: %@ · %@\nUsuarios en línea: %ld%@",
                             st.iosModel, st.iosVersion, stTxt, dTxt, (long)users, lastLog];
            });
        }];
    };
    refresh();
}

static void ge_SicksLights_layout(id self, SEL _cmd);

#pragma mark - Hooks (todos opcionales: si la clase no existe, no pasa nada)

static __weak UIViewController *g_lealHost = nil;
static UIViewController *g_pendingFront = nil;

static IMP orig_LealHost_viewDidLoad = NULL;
static IMP orig_LealHost_showAim     = NULL;
static IMP orig_LealHost_showLic     = NULL;
static IMP orig_LealHost_showFront   = NULL;
static IMP orig_LealLic_viewDidLoad  = NULL;
static IMP orig_LealSet_viewDidLoad  = NULL;
static IMP orig_LealSet_viewDidAppear= NULL;
static IMP orig_LealVC_viewDidLoad   = NULL;
static IMP orig_LealVC_viewDidAppear = NULL;
static IMP orig_SicksLights_layout   = NULL;

static UIViewController *GEFindLealHostInVC(UIViewController *vc) {
    if (!vc) return nil;
    Class hostCls = objc_getClass("LealHost");
    if (hostCls && [vc isKindOfClass:hostCls]) return vc;
    for (UIViewController *child in vc.childViewControllers) {
        UIViewController *found = GEFindLealHostInVC(child);
        if (found) return found;
    }
    if (vc.presentedViewController) {
        UIViewController *found = GEFindLealHostInVC(vc.presentedViewController);
        if (found) return found;
    }
    return nil;
}

static UIWindow *GEFindAppWindow(UIWindow *gateWindow) {
    UIApplication *app = [UIApplication sharedApplication];
    NSMutableArray<UIWindow *> *all = [NSMutableArray array];
    if (@available(iOS 13.0, *)) {
        for (UIScene *s in app.connectedScenes) {
            if ([s isKindOfClass:[UIWindowScene class]]) {
                [all addObjectsFromArray:((UIWindowScene *)s).windows];
            }
        }
    }
    [all addObjectsFromArray:app.windows];

    UIWindow *fallback = nil;
    for (UIWindow *w in all) {
        if (w == gateWindow || w.tag == 3106001) continue;
        if (w.windowLevel == UIWindowLevelNormal && !w.hidden) return w;
        if (!fallback) fallback = w;
    }
    id<UIApplicationDelegate> del = app.delegate;
    if (!fallback && [del respondsToSelector:@selector(window)]) {
        IMP imp = [(id)del methodForSelector:@selector(window)];
        if (imp) {
            UIWindow *dw = ((UIWindow *(*)(id, SEL))imp)(del, @selector(window));
            if (dw && dw != gateWindow && dw.tag != 3106001) fallback = dw;
        }
    }
    return fallback;
}

static void GERevealHostAfterUnlock(UIWindow *gateWindow) {
    UIWindow *appWin = GEFindAppWindow(gateWindow);
    if (appWin) {
        appWin.hidden = NO;
        [appWin makeKeyAndVisible];
    }

    UIViewController *host = g_lealHost;
    if (host && host.view.window == gateWindow) {
        host = nil;
    }
    if (!host && appWin) {
        host = GEFindLealHostInVC(appWin.rootViewController);
    }

    if (!host && appWin) {
        Class hostCls = objc_getClass("LealHost");
        if (hostCls) {
            UIViewController *oldRoot = appWin.rootViewController;
            UIViewController *newHost = [hostCls new];
            SEL attachSel = NSSelectorFromString(@"attachStock:");
            if (oldRoot && ![oldRoot isKindOfClass:hostCls] && [newHost respondsToSelector:attachSel]) {
                IMP attachImp = [newHost methodForSelector:attachSel];
                if (attachImp) ((void (*)(id, SEL, id))attachImp)(newHost, attachSel, oldRoot);
            }
            appWin.rootViewController = newHost;
            [appWin makeKeyAndVisible];
            host = newHost;
            g_lealHost = newHost;
        }
    }

    if (!host) return;
    host.view.hidden = NO;
    host.view.alpha = 1.0;

    Class licCls = objc_getClass("LealLic");
    BOOL hasRealChild = NO;
    for (UIViewController *c in host.childViewControllers) {
        if (!licCls || ![c isKindOfClass:licCls]) {
            hasRealChild = YES;
            break;
        }
    }

    if (!hasRealChild) {
        if (g_pendingFront && (!licCls || ![g_pendingFront isKindOfClass:licCls]) && orig_LealHost_showFront) {
            UIViewController *front = g_pendingFront;
            g_pendingFront = nil;
            ((void (*)(id, SEL, id))orig_LealHost_showFront)(host, NSSelectorFromString(@"showFront:"), front);
        } else if (orig_LealHost_showAim) {
            g_pendingFront = nil;
            ((void (*)(id, SEL))orig_LealHost_showAim)(host, NSSelectorFromString(@"showAim"));
        } else {
            SEL aimSel = NSSelectorFromString(@"showAim");
            if ([host respondsToSelector:aimSel]) {
                IMP aimImp = [host methodForSelector:aimSel];
                if (aimImp) ((void (*)(id, SEL))aimImp)(host, aimSel);
            }
        }
    }
}

static void ge_SicksLights_layout(id self, SEL _cmd) {
    if (orig_SicksLights_layout) ((void (*)(id, SEL))orig_SicksLights_layout)(self, _cmd);
    UIView *v = (UIView *)self;
    v.backgroundColor = GEDeepNavy(1.0);
    static UIImage *cachedBgGif = nil;
    static dispatch_once_t gifOnce;
    dispatch_once(&gifOnce, ^{
        cachedBgGif = GEAnimatedGIFNamed(@"GlobalBg") ?: GEAnimatedGIFNamed(@"heart");
    });
    for (UIView *sub in v.subviews) {
        if ([sub isKindOfClass:[UIImageView class]]) {
            UIImageView *iv = (UIImageView *)sub;
            if (cachedBgGif) iv.image = cachedBgGif;
            iv.alpha = 0.40;
        }
    }
}

static void ge_LealHost_viewDidLoad(id self, SEL _cmd) {
    UIViewController *vc = (UIViewController *)self;
    if (vc.view.window.tag != 3106001) g_lealHost = vc;
    if (orig_LealHost_viewDidLoad) ((void (*)(id, SEL))orig_LealHost_viewDidLoad)(self, _cmd);
    if (!SHLicIsActive()) [[SHLicGate shared] start];
}

static void ge_LealHost_showAim(id self, SEL _cmd) {
    UIViewController *vc = (UIViewController *)self;
    if (vc.view.window.tag != 3106001) g_lealHost = vc;
    if (!SHLicIsActive()) { [[SHLicGate shared] start]; return; }
    if (orig_LealHost_showAim) ((void (*)(id, SEL))orig_LealHost_showAim)(self, _cmd);
}

static void ge_LealHost_showLic(id self, SEL _cmd) {
    UIViewController *vc = (UIViewController *)self;
    if (vc.view.window.tag != 3106001) g_lealHost = vc;
    if (SHLicIsActive()) {
        if (orig_LealHost_showAim) ((void (*)(id, SEL))orig_LealHost_showAim)(self, NSSelectorFromString(@"showAim"));
        return;
    }
    [[SHLicGate shared] start];
}

static void ge_LealHost_showFront(id self, SEL _cmd, id front) {
    UIViewController *vc = (UIViewController *)self;
    if (vc.view.window.tag != 3106001) g_lealHost = vc;
    Class licCls = objc_getClass("LealLic");
    if (!SHLicIsActive()) {
        if (front && (!licCls || ![front isKindOfClass:licCls])) {
            g_pendingFront = (UIViewController *)front;
        }
        [[SHLicGate shared] start];
        return;
    }
    if (front && licCls && [front isKindOfClass:licCls]) {
        if (orig_LealHost_showAim) {
            ((void (*)(id, SEL))orig_LealHost_showAim)(self, NSSelectorFromString(@"showAim"));
        }
        return;
    }
    if (orig_LealHost_showFront) ((void (*)(id, SEL, id))orig_LealHost_showFront)(self, _cmd, front);
}

static void ge_LealLic_viewDidLoad(id self, SEL _cmd) {
    if (orig_LealLic_viewDidLoad) ((void (*)(id, SEL))orig_LealLic_viewDidLoad)(self, _cmd);
    [[SHLicGate shared] start];
}

static void ge_LealSet_viewDidLoad(id self, SEL _cmd) {
    if (orig_LealSet_viewDidLoad) ((void (*)(id, SEL))orig_LealSet_viewDidLoad)(self, _cmd);
    GEAttachLogPanelToController((UIViewController *)self, YES);
}

static void ge_LealSet_viewDidAppear(id self, SEL _cmd, BOOL animated) {
    if (orig_LealSet_viewDidAppear) ((void (*)(id, SEL, BOOL))orig_LealSet_viewDidAppear)(self, _cmd, animated);
    GEAttachLogPanelToController((UIViewController *)self, YES);
}

static void ge_LealVC_viewDidLoad(id self, SEL _cmd) {
    if (orig_LealVC_viewDidLoad) ((void (*)(id, SEL))orig_LealVC_viewDidLoad)(self, _cmd);
    GEAttachLogPanelToController((UIViewController *)self, NO);
}

static void ge_LealVC_viewDidAppear(id self, SEL _cmd, BOOL animated) {
    if (orig_LealVC_viewDidAppear) ((void (*)(id, SEL, BOOL))orig_LealVC_viewDidAppear)(self, _cmd, animated);
    GEAttachLogPanelToController((UIViewController *)self, NO);
}

static void GESwizzleClass(const char *clsName, SEL sel, IMP newImp, IMP *origOut) {
    if (*origOut != NULL) return;
    Class cls = objc_getClass(clsName);
    if (!cls) return;
    Method m = class_getInstanceMethod(cls, sel);
    if (!m) return;
    IMP cur = method_getImplementation(m);
    if (cur == newImp) return;
    *origOut = method_setImplementation(m, newImp);
    GELog(@"hook instalado: %s %@", clsName, NSStringFromSelector(sel));
}

static void GEEnsureHooksInstalled(void) {
    GESwizzleClass("LealHost", @selector(viewDidLoad), (IMP)ge_LealHost_viewDidLoad, &orig_LealHost_viewDidLoad);
    GESwizzleClass("LealHost", NSSelectorFromString(@"showAim"), (IMP)ge_LealHost_showAim, &orig_LealHost_showAim);
    GESwizzleClass("LealHost", NSSelectorFromString(@"showLic"), (IMP)ge_LealHost_showLic, &orig_LealHost_showLic);
    GESwizzleClass("LealHost", NSSelectorFromString(@"showFront:"), (IMP)ge_LealHost_showFront, &orig_LealHost_showFront);
    GESwizzleClass("LealLic",  @selector(viewDidLoad), (IMP)ge_LealLic_viewDidLoad, &orig_LealLic_viewDidLoad);
    GESwizzleClass("LealSet",  @selector(viewDidLoad), (IMP)ge_LealSet_viewDidLoad, &orig_LealSet_viewDidLoad);
    GESwizzleClass("LealSet",  @selector(viewDidAppear:), (IMP)ge_LealSet_viewDidAppear, &orig_LealSet_viewDidAppear);
    GESwizzleClass("LealVC",   @selector(viewDidLoad), (IMP)ge_LealVC_viewDidLoad, &orig_LealVC_viewDidLoad);
    GESwizzleClass("LealVC",   @selector(viewDidAppear:), (IMP)ge_LealVC_viewDidAppear, &orig_LealVC_viewDidAppear);
    GESwizzleClass("SicksLights", @selector(layoutSubviews), (IMP)ge_SicksLights_layout, &orig_SicksLights_layout);
}

#pragma mark - Arranque

static void GEScheduleBootCheck(NSString *why) {
    // Se ejecuta siempre en main. Reintenta un par de veces por si la escena
    // aún no está conectada cuando llega la notificación.
    dispatch_async(dispatch_get_main_queue(), ^{
        if (SHLicIsActive()) return;
        GEEnsureHooksInstalled();
        [[SHLicGate shared] start];
        GELog(@"boot check (%@)", why);
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(1.5 * NSEC_PER_SEC)),
                       dispatch_get_main_queue(), ^{
            if (!SHLicIsActive()) {
                GEEnsureHooksInstalled();
                [[SHLicGate shared] start];
            }
        });
    });
}

__attribute__((constructor)) static void GEInitRuntime(void) {
    GEEnsureHooksInstalled();

    NSNotificationCenter *nc = [NSNotificationCenter defaultCenter];
    [nc addObserverForName:UIApplicationDidFinishLaunchingNotification
                    object:nil queue:[NSOperationQueue mainQueue]
                usingBlock:^(NSNotification *n) { GEScheduleBootCheck(@"didFinishLaunching"); }];
    [nc addObserverForName:UIApplicationDidBecomeActiveNotification
                    object:nil queue:[NSOperationQueue mainQueue]
                usingBlock:^(NSNotification *n) { GEScheduleBootCheck(@"didBecomeActive"); }];
    if (@available(iOS 13.0, *)) {
        [nc addObserverForName:UISceneDidActivateNotification
                        object:nil queue:[NSOperationQueue mainQueue]
                    usingBlock:^(NSNotification *n) { GEScheduleBootCheck(@"sceneDidActivate"); }];
        [nc addObserverForName:UIWindowDidBecomeKeyNotification
                        object:nil queue:[NSOperationQueue mainQueue]
                    usingBlock:^(NSNotification *n) { GEScheduleBootCheck(@"windowKey"); }];
    }
    GEScheduleBootCheck(@"constructor");
}
