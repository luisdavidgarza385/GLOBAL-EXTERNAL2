// Tweak.x — Global External: gate estricto + fix bug pantalla + UI azulito + Log
// Compilar con Theos en macOS / GitHub Actions: make package

#import <Foundation/Foundation.h>
#import <UIKit/UIKit.h>
#import <objc/runtime.h>
#import "../SHLic/SHLic.h"

@interface LealHost : UIViewController
- (void)showFront:(id)sender;
- (void)showAim;
- (void)showLic;
@end

@interface LealVC : UIViewController
@end

// Bloquea la segunda interfaz hasta que el login web de SHLicGate valide la clave
%hook LealHost

- (void)viewDidLoad {
    %orig;
    if (!SHLicIsActive()) {
        self.view.hidden = YES;
        __weak typeof(self) weakSelf = self;
        [SHLicGate shared].onSuccess = ^{
            weakSelf.view.hidden = NO;
            [weakSelf showAim];
        };
        [[SHLicGate shared] start];
    }
}

- (void)showAim {
    if (!SHLicIsActive()) {
        [[SHLicGate shared] present];
        return;
    }
    %orig;
}

%end

// Inyecta el panel Log (modelo iOS + usuarios en tiempo real + WhatsApp + David) debajo de Ajustes
%hook LealVC

- (void)viewDidLoad {
    %orig;
    self.view.tintColor = [UIColor colorWithRed:0.0 green:0.71 blue:1.0 alpha:1.0];

    UIView *logCard = [[UIView alloc] initWithFrame:CGRectMake(16, self.view.bounds.size.height - 150, self.view.bounds.size.width - 32, 126)];
    logCard.autoresizingMask = UIViewAutoresizingFlexibleWidth | UIViewAutoresizingFlexibleTopMargin;
    logCard.backgroundColor = [UIColor colorWithRed:0.03 green:0.10 blue:0.20 alpha:0.94];
    logCard.layer.cornerRadius = 14;
    logCard.layer.borderWidth = 1.2;
    logCard.layer.borderColor = [UIColor colorWithRed:0.0 green:0.71 blue:1.0 alpha:0.75].CGColor;

    SHLicStore *st = [SHLicStore shared];
    UILabel *hdr = [[UILabel alloc] initWithFrame:CGRectMake(14, 10, logCard.bounds.size.width - 28, 20)];
    hdr.autoresizingMask = UIViewAutoresizingFlexibleWidth;
    hdr.text = [NSString stringWithFormat:@"GLOBAL EXTERNAL · LOG EN VIVO (Dev: David)"];
    hdr.font = [UIFont systemFontOfSize:12 weight:UIFontWeightBold];
    hdr.textColor = [UIColor colorWithRed:0.22 green:0.91 blue:1.0 alpha:1.0];
    [logCard addSubview:hdr];

    UILabel *info = [[UILabel alloc] initWithFrame:CGRectMake(14, 34, logCard.bounds.size.width - 28, 38)];
    info.autoresizingMask = UIViewAutoresizingFlexibleWidth;
    info.numberOfLines = 2;
    info.font = [UIFont systemFontOfSize:12 weight:UIFontWeightMedium];
    info.textColor = [UIColor whiteColor];
    info.text = [NSString stringWithFormat:@"Modelo: %@ · iOS %@\nUsuarios conectados: cargando...", st.iosModel, st.iosVersion];
    [logCard addSubview:info];

    UIButton *wa = [UIButton buttonWithType:UIButtonTypeSystem];
    wa.frame = CGRectMake(14, 80, logCard.bounds.size.width - 28, 34);
    wa.autoresizingMask = UIViewAutoresizingFlexibleWidth;
    wa.backgroundColor = [UIColor colorWithRed:0.0 green:0.71 blue:1.0 alpha:1.0];
    wa.layer.cornerRadius = 9;
    [wa setTitle:@"WhatsApp · Global External" forState:UIControlStateNormal];
    [wa setTitleColor:[UIColor colorWithRed:0.01 green:0.07 blue:0.15 alpha:1.0] forState:UIControlStateNormal];
    wa.titleLabel.font = [UIFont systemFontOfSize:12 weight:UIFontWeightBold];
    [wa addTarget:[SHLicGate shared] action:@selector(openWhatsApp) forControlEvents:UIControlEventTouchUpInside];
    [logCard addSubview:wa];

    [self.view addSubview:logCard];

    [SHLicValidator fetchLiveLogWithCompletion:^(NSInteger activeUsers, NSArray<NSDictionary *> *recentLogins) {
        dispatch_async(dispatch_get_main_queue(), ^{
            info.text = [NSString stringWithFormat:@"Modelo: %@ · iOS %@\nUsuarios conectados en línea: %ld",
                         st.iosModel, st.iosVersion, (long)activeUsers];
        });
    }];
}

%end
