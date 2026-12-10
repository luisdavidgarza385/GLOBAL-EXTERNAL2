//
//  SHLic.h
//  Global External - módulo de licencias web obligatoria + UI Azulito + Log en vivo
//  Developer: David
//

#import <Foundation/Foundation.h>
#import <UIKit/UIKit.h>

typedef NS_ENUM(NSInteger, SHLicStatus) {
    SHLicStatusNone = 0,
    SHLicStatusValid,
    SHLicStatusInvalid,
    SHLicStatusExpired,
    SHLicStatusBanned,
    SHLicStatusOtherDevice,
    SHLicStatusOffline,
    SHLicStatusTampered
};

@interface SHLicResult : NSObject
@property (nonatomic, assign) SHLicStatus status;
@property (nonatomic, assign) BOOL valid;
@property (nonatomic, copy)   NSString *message;
@property (nonatomic, copy)   NSString *expiresRaw;
@property (nonatomic, strong) NSDate   *expiresAt;
@property (nonatomic, assign) NSInteger activeUsers;
+ (instancetype)result:(SHLicStatus)status message:(NSString *)message expires:(NSDate *)expires;
- (NSString *)daysRemainingText;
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
@property (nonatomic, strong, readonly) NSDate *savedAt;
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
@property (nonatomic, strong, readonly) SHLicResult *lastResult;
@property (nonatomic, copy) void (^onSuccess)(void);
@end

BOOL SHLicIsActive(void);
