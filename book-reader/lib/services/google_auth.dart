import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:google_sign_in/google_sign_in.dart';

import '../config.dart';

/// Đăng nhập tài khoản Google của người dùng và lấy mã truy cập Drive.
class GoogleAuth extends ChangeNotifier {
  GoogleSignInAccount? account;
  String? lastError;
  bool _initialized = false;
  String? _token;

  bool get isSupported =>
      !kIsWeb && (defaultTargetPlatform == TargetPlatform.android || defaultTargetPlatform == TargetPlatform.iOS);
  bool get isSignedIn => account != null;

  Future<void> init() async {
    if (_initialized || !isSupported) return;
    _initialized = true;
    try {
      await GoogleSignIn.instance.initialize(serverClientId: AppConfig.googleServerClientId);
      GoogleSignIn.instance.authenticationEvents.listen(
        (e) {
          account = switch (e) {
            GoogleSignInAuthenticationEventSignIn() => e.user,
            GoogleSignInAuthenticationEventSignOut() => null,
          };
          _token = null;
          notifyListeners();
        },
        onError: (Object e) {
          lastError = _describe(e);
          notifyListeners();
        },
      );
      await GoogleSignIn.instance.attemptLightweightAuthentication();
    } catch (e) {
      lastError = _describe(e);
      notifyListeners();
    }
  }

  /// Mở hộp thoại chọn tài khoản Google và xin quyền Drive.
  Future<bool> signIn() async {
    if (!isSupported) {
      lastError = 'Đăng nhập Google chỉ có trên điện thoại.';
      notifyListeners();
      return false;
    }
    await init();
    try {
      lastError = null;
      account = await GoogleSignIn.instance.authenticate(scopeHint: AppConfig.driveScopes);
      final auth = await account!.authorizationClient.authorizeScopes(AppConfig.driveScopes);
      _token = auth.accessToken;
      notifyListeners();
      return true;
    } catch (e) {
      lastError = _describe(e);
      notifyListeners();
      return false;
    }
  }

  Future<void> signOut() async {
    try {
      await GoogleSignIn.instance.disconnect();
    } catch (_) {
      await GoogleSignIn.instance.signOut();
    }
    account = null;
    _token = null;
    notifyListeners();
  }

  /// Mã truy cập Drive. [interactive] = được phép hiện hộp thoại xin quyền.
  Future<String?> accessToken({bool interactive = false, bool refresh = false}) async {
    final acc = account;
    if (acc == null) return null;
    if (refresh && _token != null) {
      await acc.authorizationClient.clearAuthorizationToken(accessToken: _token!);
      _token = null;
    }
    if (_token != null) return _token;
    var auth = await acc.authorizationClient.authorizationForScopes(AppConfig.driveScopes);
    if (auth == null && interactive) {
      auth = await acc.authorizationClient.authorizeScopes(AppConfig.driveScopes);
    }
    _token = auth?.accessToken;
    return _token;
  }

  String _describe(Object e) {
    if (e is GoogleSignInException) {
      return switch (e.code) {
        GoogleSignInExceptionCode.canceled => 'Đã huỷ đăng nhập.',
        GoogleSignInExceptionCode.clientConfigurationError =>
          'Cấu hình Google chưa đúng (OAuth client Android / SHA-1). ${e.description ?? ''}',
        _ => 'Lỗi đăng nhập Google: ${e.description ?? e.code.name}',
      };
    }
    return 'Lỗi đăng nhập Google: $e';
  }
}
