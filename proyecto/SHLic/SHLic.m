//
//  SHLic.m
//  Global External - módulo de licencias web obligatoria + UI Azulito + Log en vivo
//  Developer: David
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

static NSString *const kGEServerBase = @"https://global-external-panel.vercel.app";
static NSString *const kGEWhatsApp   = @"https://wa.me/+50232509982";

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
        NSNumber *delay = gif[(__bridge NSString *)kCGImagePropertyGIFUnclampedDelayTime] ?: gif[(__bridge NSString *)kCGImagePropertyGIFDelayTime];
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

@implementation SHLicResult
+ (instancetype)result:(SHLicStatus)status message:(NSString *)message expires:(NSDate *)expires {
    SHLicResult *r = [SHLicResult new];
    r.status    = status;
    r.valid     = (status == SHLicStatusValid);
    r.message   = message ?: @"";
    r.expiresAt = expires;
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
        NSString *vid = nil;
        if ([[UIDevice currentDevice] respondsToSelector:@selector(identifierForVendor)]) {
            vid = [[[UIDevice currentDevice] identifierForVendor] UUIDString];
        }
        if (vid.length == 0) vid = [[NSUUID UUID] UUIDString];
        _hwid = [vid copy];

        struct utsname systemInfo;
        uname(&systemInfo);
        NSString *hw = [NSString stringWithCString:systemInfo.machine encoding:NSUTF8StringEncoding] ?: @"iPhone";
        _iosModel   = [NSString stringWithFormat:@"%@ (%@)", [UIDevice currentDevice].model ?: @"iPhone", hw];
        _iosVersion = [[UIDevice currentDevice].systemVersion copy] ?: @"iOS";

        NSUserDefaults *ud = [NSUserDefaults standardUserDefaults];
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

- (NSString *)sanitize:(NSString *)key {
    if (![key isKindOfClass:[NSString class]]) return @"";
    NSString *s = [key stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
    s = [s stringByReplacingOccurrencesOfString:@"\u00A0" withString:@""];
    s = [s stringByReplacingOccurrencesOfString:@" " withString:@""];
    return [s uppercaseString];
}
@end

// ---------------------------------------------------------------------------
// Seguridad básica de integridad del bundle y contra manipulación
// ---------------------------------------------------------------------------

static BOOL GEVerifyBundleIntegrity(void) {
    NSDictionary *info = [[NSBundle mainBundle] infoDictionary];
    NSString *disp = info[@"CFBundleDisplayName"] ?: info[@"CFBundleName"] ?: @"";
    if (disp.length > 0 && ![disp isEqualToString:@"Global External"]) {
        return NO;
    }
    uint32_t count = _dyld_image_count();
    for (uint32_t i = 0; i < count; i++) {
        const char *name = _dyld_get_image_name(i);
        if (!name) continue;
        NSString *path = [NSString stringWithUTF8String:name];
        if ([path containsString:@"MobileSubstrate"] ||
            [path containsString:@"TweakInject"] ||
            [path containsString:@"Shadow"] ||
            [path containsString:@"Crack"]) {
            return NO;
        }
    }
    return YES;
}

// ---------------------------------------------------------------------------
// Validador remoto obligatorio
// ---------------------------------------------------------------------------

@interface SHLicValidator ()
+ (NSDate *)parseDate:(id)value;
+ (SHLicResult *)validateRemote:(NSString *)key url:(NSString *)urlString;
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
                           message:@"No verificar: escribe una licencia válida."
                           expires:nil];
    }

    SHLicResult *remote = [self validateRemote:k url:[SHLicConfig shared].checkURL];
    if (remote) return remote;

    return [SHLicResult result:SHLicStatusOffline
                       message:@"No verificar: sin conexión con el servidor de licencias."
                       expires:nil];
}

+ (SHLicResult *)validateSavedKey {
    NSString *saved = [SHLicStore shared].savedKey;
    if (saved.length == 0) {
        return [SHLicResult result:SHLicStatusNone message:@"" expires:nil];
    }
    return [self validateKey:saved];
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

+ (SHLicResult *)validateRemote:(NSString *)key url:(NSString *)urlString {
    NSURL *url = [NSURL URLWithString:urlString];
    if (!url) return nil;

    SHLicStore *st = [SHLicStore shared];
    NSMutableURLRequest *req = [NSMutableURLRequest requestWithURL:url];
    req.HTTPMethod = @"POST";
    req.timeoutInterval = 12.0;
    [req setValue:@"application/json" forHTTPHeaderField:@"Content-Type"];

    NSDictionary *body = @{
        @"key": key,
        @"hwid": st.hwid,
        @"iosModel": st.iosModel,
        @"iosVersion": st.iosVersion,
        @"appName": [SHLicConfig shared].appName
    };
    req.HTTPBody = [NSJSONSerialization dataWithJSONObject:body options:0 error:nil];

    __block NSData *data = nil;
    __block NSError *err = nil;
    dispatch_semaphore_t sem = dispatch_semaphore_create(0);
    NSURLSessionDataTask *task =
        [[NSURLSession sharedSession] dataTaskWithRequest:req
                                        completionHandler:^(NSData *d, NSURLResponse *r, NSError *e) {
        data = d; err = e;
        dispatch_semaphore_signal(sem);
    }];
    [task resume];
    dispatch_semaphore_wait(sem, dispatch_time(DISPATCH_TIME_NOW, (int64_t)(14 * NSEC_PER_SEC)));

    if (err || !data) return nil;
    NSDictionary *json = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
    if (![json isKindOfClass:[NSDictionary class]]) return nil;

    BOOL ok = [json[@"ok"] boolValue] && [json[@"valid"] boolValue];
    NSString *msg = json[@"mensaje"] ?: json[@"message"] ?: @"";
    NSString *estado = [(json[@"estado"] ?: @"") lowercaseString];
    NSString *expRaw = [json[@"expira"] isKindOfClass:[NSString class]] ? json[@"expira"] : @"";

    if ([estado isEqualToString:@"banned"]) {
        return [SHLicResult result:SHLicStatusBanned message:(msg.length ? msg : @"Licencia bloqueada.") expires:nil];
    }
    if ([estado isEqualToString:@"expired"]) {
        return [SHLicResult result:SHLicStatusExpired message:(msg.length ? msg : @"Licencia expirada.") expires:[self parseDate:expRaw]];
    }
    if ([estado isEqualToString:@"other_device"]) {
        return [SHLicResult result:SHLicStatusOtherDevice message:(msg.length ? msg : @"Licencia vinculada a otro dispositivo.") expires:nil];
    }
    if (ok) {
        SHLicResult *res = [SHLicResult result:SHLicStatusValid
                                       message:(msg.length ? msg : @"Acceso autorizado · Global External")
                                       expires:[self parseDate:expRaw]];
        res.expiresRaw = expRaw;
        res.activeUsers = [json[@"activeUsers"] integerValue];
        return res;
    }

    return [SHLicResult result:SHLicStatusInvalid
                       message:(msg.length ? msg : @"No verificar: licencia no válida.")
                       expires:nil];
}

+ (void)sendHeartbeatWithCompletion:(void (^)(BOOL, NSInteger))completion {
    SHLicStore *st = [SHLicStore shared];
    if (st.savedKey.length == 0) {
        if (completion) completion(NO, 0);
        return;
    }
    NSURL *url = [NSURL URLWithString:[SHLicConfig shared].heartbeatURL];
    if (!url) { if (completion) completion(NO, 0); return; }

    NSMutableURLRequest *req = [NSMutableURLRequest requestWithURL:url];
    req.HTTPMethod = @"POST";
    req.timeoutInterval = 10.0;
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
        BOOL active = [j[@"ok"] boolValue] && [j[@"active"] boolValue];
        NSInteger users = [j[@"activeUsers"] integerValue];
        if (completion) completion(active, users);
    }] resume];
}

+ (void)fetchLiveLogWithCompletion:(void (^)(NSInteger, NSArray<NSDictionary *> *))completion {
    NSURL *url = [NSURL URLWithString:[SHLicConfig shared].statsURL];
    if (!url) { if (completion) completion(0, @[]); return; }
    [[[NSURLSession sharedSession] dataTaskWithURL:url
                                 completionHandler:^(NSData *d, NSURLResponse *r, NSError *e) {
        if (e || !d) { if (completion) completion(0, @[]); return; }
        NSDictionary *j = [NSJSONSerialization JSONObjectWithData:d options:0 error:nil];
        NSInteger users = [j[@"activeUsers"] integerValue];
        NSArray *logs = [j[@"recentLogins"] isKindOfClass:[NSArray class]] ? j[@"recentLogins"] : @[];
        if (completion) completion(users, logs);
    }] resume];
}

@end

// ---------------------------------------------------------------------------
// Puerta de Login (UIWindowScene + Azulito + Apple Neón + GIF Corazón)
// ---------------------------------------------------------------------------

@interface SHLicGate () <UITextFieldDelegate>
@property (nonatomic, strong) UIWindow *window;
@property (nonatomic, strong) UITextField *field;
@property (nonatomic, strong) UILabel *status;
@property (nonatomic, strong) UIButton *activate;
@property (nonatomic, strong) UIButton *wipe;
@property (nonatomic, strong) UIActivityIndicatorView *spin;
@property (nonatomic, strong) NSTimer *heartbeatTimer;
@property (nonatomic, strong) NSTimer *reassertTimer;
@property (nonatomic, assign, readwrite) NSInteger activeUsers;
@property (nonatomic, strong, readwrite) SHLicResult *lastResult;
@property (nonatomic, assign) BOOL licensedFlag;
@property (nonatomic, assign) BOOL checkingSaved;
- (void)setStatus:(NSString *)text color:(UIColor *)color;
- (UILabel *)label:(NSString *)text size:(CGFloat)size weight:(UIFontWeight)weight color:(UIColor *)color;
- (void)startHeartbeat;
- (void)startReassert;
- (void)activateTapped;
- (void)wipeTapped;
- (void)textChanged;
- (UIWindowScene *)activeWindowScene;
@end

@implementation SHLicGate

+ (instancetype)shared {
    static SHLicGate *s;
    static dispatch_once_t once;
    dispatch_once(&once, ^{ s = [SHLicGate new]; });
    return s;
}

- (UIWindowScene *)activeWindowScene {
    if (@available(iOS 13.0, *)) {
        UIWindowScene *fallback = nil;
        for (UIScene *scene in [UIApplication sharedApplication].connectedScenes) {
            if (![scene isKindOfClass:[UIWindowScene class]]) continue;
            UIWindowScene *ws = (UIWindowScene *)scene;
            if (ws.activationState == UISceneActivationStateForegroundActive) {
                return ws;
            }
            if (!fallback) fallback = ws;
        }
        return fallback;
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
        [self startReassert];
        if ([SHLicStore shared].savedKey.length == 0 || self.checkingSaved) {
            return;
        }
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
                    [self setStatus:(r.message.length ? r.message : @"No verificar: licencia inválida.")
                              color:[UIColor systemOrangeColor]];
                }
            });
        });
    });
}

- (void)startReassert {
    if (self.reassertTimer) return;
    self.reassertTimer = [NSTimer scheduledTimerWithTimeInterval:0.5 repeats:YES block:^(NSTimer * _Nonnull t) {
        if (self.licensedFlag) {
            [t invalidate];
            self.reassertTimer = nil;
            return;
        }
        [self present];
    }];
}

- (BOOL)isLicensed {
    return self.licensedFlag;
}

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
    UIWindowScene *scene = [self activeWindowScene];
    if (!scene) {
        // Si la escena aún no está conectada, reintenta en 0.15s
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.15 * NSEC_PER_SEC)),
                       dispatch_get_main_queue(), ^{
            if (!self.licensedFlag) [self present];
        });
        return;
    }

    if (self.window) {
        if (!self.window.windowScene) self.window.windowScene = scene;
        [self.window setHidden:NO];
        [self.window makeKeyAndVisible];
        return;
    }

    UIViewController *vc = [UIViewController new];
    vc.view.backgroundColor = GEDeepNavy(1.0);
    CGFloat w = scene.coordinateSpace.bounds.size.width;
    CGFloat h = scene.coordinateSpace.bounds.size.height;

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

    UIImage *logoImg = [self bundleImageNamed:@[@"GlobalLogo", @"AppleNeonLogo", @"StarHacksLogo", @"Icon"]];
    UIImageView *logoView = [[UIImageView alloc] initWithFrame:CGRectMake((w - 92) / 2.0, 82, 92, 92)];
    logoView.contentMode = UIViewContentModeScaleAspectFit;
    logoView.layer.cornerRadius = 22;
    logoView.layer.masksToBounds = YES;
    logoView.layer.borderWidth = 1.5;
    logoView.layer.borderColor = GECyanGlow(0.85).CGColor;
    if (logoImg) {
        logoView.image = logoImg;
    } else {
        logoView.backgroundColor = [UIColor colorWithRed:0.00 green:0.25 blue:0.48 alpha:0.6];
    }
    [vc.view addSubview:logoView];

    UILabel *title = [self label:@"GLOBAL EXTERNAL" size:24 weight:UIFontWeightHeavy color:GECyanGlow(1.0)];
    title.textAlignment = NSTextAlignmentCenter;
    title.frame = CGRectMake(16, 186, w - 32, 32);
    [vc.view addSubview:title];

    UILabel *devLbl = [self label:@"Developer: David · Verificación Web Obligatoria"
                             size:12
                           weight:UIFontWeightSemibold
                            color:[UIColor colorWithRed:0.65 green:0.88 blue:1.0 alpha:0.85]];
    devLbl.textAlignment = NSTextAlignmentCenter;
    devLbl.frame = CGRectMake(16, 218, w - 32, 18);
    [vc.view addSubview:devLbl];

    _field = [[UITextField alloc] initWithFrame:CGRectMake(28, 258, w - 56, 52)];
    _field.backgroundColor = [UIColor colorWithRed:0.04 green:0.13 blue:0.25 alpha:0.9];
    _field.layer.cornerRadius = 12;
    _field.layer.borderWidth = 1.2;
    _field.layer.borderColor = GENeonBlue(0.65).CGColor;
    _field.textColor = [UIColor whiteColor];
    _field.tintColor = GECyanGlow(1.0);
    _field.font = [UIFont monospacedSystemFontOfSize:15 weight:UIFontWeightSemibold];
    _field.autocapitalizationType = UITextAutocapitalizationTypeAllCharacters;
    _field.autocorrectionType = UITextAutocorrectionTypeNo;
    _field.spellCheckingType = UITextSpellCheckingTypeNo;
    _field.returnKeyType = UIReturnKeyGo;
    _field.delegate = self;
    _field.attributedPlaceholder =
        [[NSAttributedString alloc] initWithString:@"GLOBAL-XXXX-XXXX-XXXX"
                                        attributes:@{NSForegroundColorAttributeName: [UIColor colorWithWhite:1 alpha:0.35]}];
    _field.leftView = [[UIView alloc] initWithFrame:CGRectMake(0, 0, 14, 52)];
    _field.leftViewMode = UITextFieldViewModeAlways;
    [vc.view addSubview:_field];

    NSString *saved = [SHLicStore shared].savedKey;
    if (saved.length) _field.text = saved;

    _activate = [UIButton buttonWithType:UIButtonTypeSystem];
    _activate.frame = CGRectMake(28, 324, w - 56, 52);
    _activate.backgroundColor = GENeonBlue(1.0);
    _activate.layer.cornerRadius = 12;
    [_activate setTitle:@"VERIFICAR Y ENTRAR" forState:UIControlStateNormal];
    [_activate setTitleColor:[UIColor colorWithRed:0.01 green:0.07 blue:0.15 alpha:1] forState:UIControlStateNormal];
    _activate.titleLabel.font = [UIFont systemFontOfSize:15 weight:UIFontWeightBold];
    [_activate addTarget:self action:@selector(activateTapped) forControlEvents:UIControlEventTouchUpInside];
    [vc.view addSubview:_activate];

    UIButton *waBtn = [UIButton buttonWithType:UIButtonTypeSystem];
    waBtn.frame = CGRectMake(28, 388, w - 56, 46);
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
    _wipe.frame = CGRectMake(28, 442, w - 56, 38);
    [_wipe setTitle:@"Borrar licencia guardada" forState:UIControlStateNormal];
    [_wipe setTitleColor:[UIColor colorWithWhite:1 alpha:0.6] forState:UIControlStateNormal];
    _wipe.titleLabel.font = [UIFont systemFontOfSize:13 weight:UIFontWeightMedium];
    [_wipe addTarget:self action:@selector(wipeTapped) forControlEvents:UIControlEventTouchUpInside];
    [vc.view addSubview:_wipe];

    _status = [self label:@"" size:13 weight:UIFontWeightMedium color:GECyanGlow(0.85)];
    _status.numberOfLines = 0;
    _status.textAlignment = NSTextAlignmentCenter;
    _status.frame = CGRectMake(28, 488, w - 56, 68);
    [vc.view addSubview:_status];

    _spin = [[UIActivityIndicatorView alloc] initWithActivityIndicatorStyle:UIActivityIndicatorViewStyleMedium];
    _spin.color = GECyanGlow(1.0);
    _spin.center = CGPointMake(w / 2.0, 576);
    [vc.view addSubview:_spin];

    _window = [[UIWindow alloc] initWithWindowScene:scene];
    _window.frame = scene.coordinateSpace.bounds;
    _window.windowLevel = UIWindowLevelAlert + 500;
    _window.rootViewController = vc;
    [_window makeKeyAndVisible];

    [_field addTarget:self action:@selector(textChanged) forControlEvents:UIControlEventEditingChanged];
}

- (void)openWhatsApp {
    NSURL *u = [NSURL URLWithString:[SHLicConfig shared].whatsapp];
    if (u) [[UIApplication sharedApplication] openURL:u options:@{} completionHandler:nil];
}

- (void)startHeartbeat {
    [self.heartbeatTimer invalidate];
    self.heartbeatTimer = [NSTimer scheduledTimerWithTimeInterval:45.0 repeats:YES block:^(NSTimer * _Nonnull t) {
        [SHLicValidator sendHeartbeatWithCompletion:^(BOOL active, NSInteger users) {
            dispatch_async(dispatch_get_main_queue(), ^{
                self.activeUsers = users;
                if (!active) {
                    self.licensedFlag = NO;
                    [self present];
                    [self setStatus:@"Sesión revocada o expirada en el servidor." color:[UIColor systemRedColor]];
                }
            });
        }];
    }];
}

- (void)dismiss {
    dispatch_async(dispatch_get_main_queue(), ^{
        [self.reassertTimer invalidate];
        self.reassertTimer = nil;
        [self.window setHidden:YES];
        self.window = nil;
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
        [self setStatus:@"No verificar: escribe tu licencia." color:[UIColor systemOrangeColor]];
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
                NSString *msg = [NSString stringWithFormat:@"%@\nVigencia: %@", r.message, [r daysRemainingText]];
                [self setStatus:msg color:[UIColor systemGreenColor]];
                [self startHeartbeat];
                dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.65 * NSEC_PER_SEC)),
                               dispatch_get_main_queue(), ^{
                    [self dismiss];
                });
                return;
            }

            self.licensedFlag = NO;
            [self setStatus:(r.message.length ? r.message : @"No verificar: licencia no válida.")
                      color:[UIColor systemRedColor]];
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

// ---------------------------------------------------------------------------
// Hooks en tiempo de carga: bloqueo estricto + Ajustes/Log + WhatsApp + Azulito
// ---------------------------------------------------------------------------

static IMP orig_LealHost_viewDidLoad   = NULL;
static IMP orig_LealHost_showAim       = NULL;
static IMP orig_LealHost_showLic       = NULL;
static IMP orig_LealHost_showFront     = NULL;
static IMP orig_LealLic_viewDidLoad    = NULL;
static IMP orig_LealSet_viewDidLoad    = NULL;
static IMP orig_LealSet_viewDidAppear  = NULL;
static IMP orig_LealVC_viewDidLoad     = NULL;
static IMP orig_LealVC_viewDidAppear   = NULL;
static IMP orig_SicksLights_layout     = NULL;

static void GEColorizeBlueRecursive(UIView *v) {
    if (!v || v.tag == 310699) return;
    if ([v isKindOfClass:[UISegmentedControl class]]) {
        UISegmentedControl *seg = (UISegmentedControl *)v;
        seg.selectedSegmentTintColor = GENeonBlue(0.85);
        seg.backgroundColor = GEDeepNavy(0.85);
    } else if ([v isKindOfClass:[UISwitch class]]) {
        ((UISwitch *)v).onTintColor = GENeonBlue(1.0);
    }
    for (UIView *sub in v.subviews) {
        GEColorizeBlueRecursive(sub);
    }
}

static void GEAttachLogPanelToController(UIViewController *vc, BOOL isSettings) {
    if (!vc || !vc.view) return;
    vc.view.tintColor = GENeonBlue(1.0);
    vc.view.backgroundColor = GEDeepNavy(1.0);
    GEColorizeBlueRecursive(vc.view);

    UIView *existing = [vc.view viewWithTag:310699];
    if (existing) {
        [vc.view bringSubviewToFront:existing];
        return;
    }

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
    NSString *daysTxt = res ? [res daysRemainingText] : @"Sin verificar";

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
                 @"Modelo iOS: %@ · iOS %@\nLicencia: %@ · %@\nUsuarios conectados: %ld",
                 st.iosModel, st.iosVersion, licState, daysTxt, (long)[SHLicGate shared].activeUsers];
    [logCard addSubview:info];

    UIButton *wa = [UIButton buttonWithType:UIButtonTypeSystem];
    wa.translatesAutoresizingMaskIntoConstraints = NO;
    wa.backgroundColor = GENeonBlue(1.0);
    wa.layer.cornerRadius = 9;
    [wa setTitle:@"WhatsApp · Global External (+502 3250-9982)" forState:UIControlStateNormal];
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

    [SHLicValidator fetchLiveLogWithCompletion:^(NSInteger activeUsers, NSArray<NSDictionary *> *recentLogins) {
        dispatch_async(dispatch_get_main_queue(), ^{
            SHLicResult *latest = [SHLicGate shared].lastResult;
            NSString *stTxt = latest.valid ? @"VÁLIDA" : @"NO VERIFICADA";
            NSString *dTxt = latest ? [latest daysRemainingText] : @"Sin verificar";
            info.text = [NSString stringWithFormat:
                         @"Modelo iOS: %@ · iOS %@\nLicencia: %@ · %@\nUsuarios conectados en línea: %ld",
                         st.iosModel, st.iosVersion, stTxt, dTxt, (long)activeUsers];
        });
    }];
}

static void ge_SicksLights_layout(id self, SEL _cmd) {
    if (orig_SicksLights_layout) {
        ((void (*)(id, SEL))orig_SicksLights_layout)(self, _cmd);
    }
    UIView *v = (UIView *)self;
    v.backgroundColor = GEDeepNavy(1.0);
    UIImage *bgGif = GEAnimatedGIFNamed(@"GlobalBg") ?: GEAnimatedGIFNamed(@"heart");
    for (UIView *sub in v.subviews) {
        if ([sub isKindOfClass:[UIImageView class]]) {
            UIImageView *iv = (UIImageView *)sub;
            if (bgGif) iv.image = bgGif;
            iv.alpha = 0.40;
        }
    }
}

static void ge_LealHost_viewDidLoad(id self, SEL _cmd) {
    if (orig_LealHost_viewDidLoad) {
        ((void (*)(id, SEL))orig_LealHost_viewDidLoad)(self, _cmd);
    }
    UIViewController *vc = (UIViewController *)self;
    if (!SHLicIsActive()) {
        vc.view.hidden = YES;
        __weak UIViewController *weakVC = vc;
        [SHLicGate shared].onSuccess = ^{
            UIViewController *strongVC = weakVC;
            if (!strongVC) return;
            strongVC.view.hidden = NO;
            SEL sel = NSSelectorFromString(@"showAim");
            if ([strongVC respondsToSelector:sel]) {
                IMP imp = [strongVC methodForSelector:sel];
                if (imp) ((void (*)(id, SEL))imp)(strongVC, sel);
            }
        };
        [[SHLicGate shared] start];
    }
}

static void ge_LealHost_showAim(id self, SEL _cmd) {
    if (!SHLicIsActive()) {
        UIViewController *vc = (UIViewController *)self;
        vc.view.hidden = YES;
        [[SHLicGate shared] present];
        return;
    }
    if (orig_LealHost_showAim) {
        ((void (*)(id, SEL))orig_LealHost_showAim)(self, _cmd);
    }
}

static void ge_LealHost_showLic(id self, SEL _cmd) {
    // Reemplaza la pantalla de licencia vieja de LealAIM por SHLicGate
    UIViewController *vc = (UIViewController *)self;
    if (!SHLicIsActive()) vc.view.hidden = YES;
    [[SHLicGate shared] start];
}

static void ge_LealHost_showFront(id self, SEL _cmd, id front) {
    if (!SHLicIsActive()) {
        UIViewController *vc = (UIViewController *)self;
        vc.view.hidden = YES;
        [[SHLicGate shared] present];
        return;
    }
    if (orig_LealHost_showFront) {
        ((void (*)(id, SEL, id))orig_LealHost_showFront)(self, _cmd, front);
    }
}

static void ge_LealLic_viewDidLoad(id self, SEL _cmd) {
    if (orig_LealLic_viewDidLoad) {
        ((void (*)(id, SEL))orig_LealLic_viewDidLoad)(self, _cmd);
    }
    UIViewController *vc = (UIViewController *)self;
    vc.view.hidden = YES;
    [[SHLicGate shared] start];
}

static void ge_LealSet_viewDidLoad(id self, SEL _cmd) {
    if (orig_LealSet_viewDidLoad) {
        ((void (*)(id, SEL))orig_LealSet_viewDidLoad)(self, _cmd);
    }
    GEAttachLogPanelToController((UIViewController *)self, YES);
}

static void ge_LealSet_viewDidAppear(id self, SEL _cmd, BOOL animated) {
    if (orig_LealSet_viewDidAppear) {
        ((void (*)(id, SEL, BOOL))orig_LealSet_viewDidAppear)(self, _cmd, animated);
    }
    GEAttachLogPanelToController((UIViewController *)self, YES);
}

static void ge_LealVC_viewDidLoad(id self, SEL _cmd) {
    if (orig_LealVC_viewDidLoad) {
        ((void (*)(id, SEL))orig_LealVC_viewDidLoad)(self, _cmd);
    }
    GEAttachLogPanelToController((UIViewController *)self, NO);
}

static void ge_LealVC_viewDidAppear(id self, SEL _cmd, BOOL animated) {
    if (orig_LealVC_viewDidAppear) {
        ((void (*)(id, SEL, BOOL))orig_LealVC_viewDidAppear)(self, _cmd, animated);
    }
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
}

static void GEEnsureHooksInstalled(void) {
    GESwizzleClass("LealHost",    @selector(viewDidLoad),       (IMP)ge_LealHost_viewDidLoad,   &orig_LealHost_viewDidLoad);
    GESwizzleClass("LealHost",    NSSelectorFromString(@"showAim"),    (IMP)ge_LealHost_showAim,     &orig_LealHost_showAim);
    GESwizzleClass("LealHost",    NSSelectorFromString(@"showLic"),    (IMP)ge_LealHost_showLic,     &orig_LealHost_showLic);
    GESwizzleClass("LealHost",    NSSelectorFromString(@"showFront:"), (IMP)ge_LealHost_showFront,   &orig_LealHost_showFront);
    GESwizzleClass("LealLic",     @selector(viewDidLoad),       (IMP)ge_LealLic_viewDidLoad,    &orig_LealLic_viewDidLoad);
    GESwizzleClass("LealSet",     @selector(viewDidLoad),       (IMP)ge_LealSet_viewDidLoad,    &orig_LealSet_viewDidLoad);
    GESwizzleClass("LealSet",     @selector(viewDidAppear:),    (IMP)ge_LealSet_viewDidAppear,  &orig_LealSet_viewDidAppear);
    GESwizzleClass("LealVC",      @selector(viewDidLoad),       (IMP)ge_LealVC_viewDidLoad,     &orig_LealVC_viewDidLoad);
    GESwizzleClass("LealVC",      @selector(viewDidAppear:),    (IMP)ge_LealVC_viewDidAppear,   &orig_LealVC_viewDidAppear);
    GESwizzleClass("SicksLights", @selector(layoutSubviews),    (IMP)ge_SicksLights_layout,     &orig_SicksLights_layout);
}

@interface GEBootstrap : NSObject
@end
@implementation GEBootstrap
+ (void)load {
    GEEnsureHooksInstalled();
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.35 * NSEC_PER_SEC)),
                   dispatch_get_main_queue(), ^{
        GEEnsureHooksInstalled();
        if (!SHLicIsActive()) {
            [[SHLicGate shared] start];
        }
    });
}
@end

__attribute__((constructor)) static void GEInitRuntime(void) {
    GEEnsureHooksInstalled();

    [[NSNotificationCenter defaultCenter] addObserverForName:UIApplicationDidFinishLaunchingNotification
                                                      object:nil
                                                       queue:[NSOperationQueue mainQueue]
                                                  usingBlock:^(NSNotification * _Nonnull note) {
        GEEnsureHooksInstalled();
        if (!SHLicIsActive()) {
            [[SHLicGate shared] start];
        }
    }];

    if (@available(iOS 13.0, *)) {
        [[NSNotificationCenter defaultCenter] addObserverForName:UISceneDidActivateNotification
                                                          object:nil
                                                           queue:[NSOperationQueue mainQueue]
                                                      usingBlock:^(NSNotification * _Nonnull note) {
            GEEnsureHooksInstalled();
            if (!SHLicIsActive()) {
                [[SHLicGate shared] start];
            }
        }];
    }

    [[NSNotificationCenter defaultCenter] addObserverForName:UIApplicationDidBecomeActiveNotification
                                                      object:nil
                                                       queue:[NSOperationQueue mainQueue]
                                                  usingBlock:^(NSNotification * _Nonnull note) {
        GEEnsureHooksInstalled();
        if (!SHLicIsActive()) {
            [[SHLicGate shared] start];
        }
    }];
}
