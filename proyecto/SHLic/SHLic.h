//
//  SHLic.h
//  Global External - módulo de licencias y telemetría en tiempo real
//  Developer: David
//

#import <Foundation/Foundation.h>
#import <UIKit/UIKit.h>

typedef NS_ENUM(NSInteger, SHLicStatus) {
    SHLicStatusNone = 0,      // no hay licencia guardada
    SHLicStatusValid,         // licencia verificada por la web
    SHLicStatusInvalid,       // no verificada / no existe
    SHLicStatusExpired,       // la key expiró
    SHLicStatusBanned,        // la key está bloqueada
    SHLicStatusOtherDevice,   // la key está atada a otro dispositivo
    SHLicStatusOffline,       // sin conexión al servidor web obligatorio
    SHLicStatusTampered       // integridad de la app comprometida
};

@interface SHLicResult : NSObject
@property (nonatomic, assign) SHLicStatus status;
@property (nonatomic, assign) BOOL valid;
@property (nonatomic, copy)   NSString *message;
@property (nonatomic, strong) NSDate   *expiresAt;
@property (nonatomic, assign) NSInteger activeUsers;
+ (instancetype)result:(SHLicStatus)status message:(NSString *)message expires:(NSDate *)expires;
@end

@interface SHLicConfig : NSObject
+ (instancetype)shared;
@property (nonatomic, copy, readonly) NSString *appName;
@property (nonatomic, copy, readonly) NSString *developerName;
@property (nonatomic, copy, readonly) NSString *serverBaseURL;
@property (nonatomic, copy, readonly) NSString *checkURL;
@property (nonatomic, copy, readonly) NSString *heartbeatURL;
@property (nonatomic, copy, readonly) NSString *statsURL;
@property (nonatomic, copy, readonly) NSString *whatsapp;
@property (nonatomic, copy, readonly) NSString *discord;
@property (nonatomic, assign, readonly) BOOL strictRemoteOnly;
@end

@interface SHLicStore : NSObject
+ (instancetype)shared;
@property (nonatomic, copy, readonly) NSString *hwid;
@property (nonatomic, copy, readonly) NSString *iosModel;
@property (nonatomic, copy, readonly) NSString *iosVersion;
@property (nonatomic, copy, readonly) NSString *savedKey;
@property (nonatomic, strong, readonly) NSDate   *savedAt;
- (void)saveKey:(NSString *)key;
- (void)clearKey;
- (NSString *)sanitize:(NSString *)key;
@end

@interface SHLicValidator : NSObject
+ (SHLicResult *)validateKey:(NSString *)key;
+ (SHLicResult *)validateSavedKey;
+ (void)sendHeartbeatWithCompletion:(void (^)(BOOL active, NSInteger activeUsers))completion;
+ (void)fetchLiveLogWithCompletion:(void (^)(NSInteger activeUsers, NSArray<NSDictionary *> *recentLogins))completion;
@end

@interface SHLicGate : NSObject
+ (instancetype)shared;
- (void)start;
- (void)present;
- (void)dismiss;
- (void)openWhatsApp;
- (BOOL)isLicensed;
@property (nonatomic, assign, readonly) NSInteger activeUsers;
@property (nonatomic, copy) void (^onSuccess)(void);
@end

BOOL SHLicIsActive(void);
