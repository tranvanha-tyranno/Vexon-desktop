export type Lang = 'vi' | 'en';

export function resolveLang(
  flagLang?: string,
  env: NodeJS.ProcessEnv = process.env,
  configLang?: Lang,
): Lang {
  const candidate = (flagLang ?? env.VEXON_LANG ?? configLang ?? 'vi').trim().toLowerCase();
  return candidate === 'en' ? 'en' : 'vi';
}

export interface Messages {
  loginPromptIntro: string;
  emailPrompt: string;
  emailInvalid: string;
  sendingOtp: string;
  otpSent: string;
  otpPrompt: string;
  otpInvalid: string;
  verifyingOtp: string;
  syncingModels: string;
  signedIn: string;
  loggedOut: string;
  notSignedIn: string;
  invalidKey: string;
  gatewayOnline: string;
  gatewayOffline: string;
  cancelled: string;
  updateAvailable: string;
  upToDate: string;
  noModelsSynced: string;
}

const VI: Messages = {
  loginPromptIntro: 'Đăng nhập Vexon bằng Email và mã OTP 6 số để bắt đầu code.',
  emailPrompt: 'Nhập email tài khoản Vexon',
  emailInvalid: 'Email không hợp lệ',
  sendingOtp: 'Đang gửi mã OTP 6 số...',
  otpSent: 'Đã gửi mã OTP tới',
  otpPrompt: 'Nhập mã OTP 6 số',
  otpInvalid: 'Mã OTP phải gồm đúng 6 chữ số',
  verifyingOtp: 'Đang xác thực mã OTP...',
  syncingModels: 'Đang đồng bộ danh sách model từ Vexon Gateway...',
  signedIn: 'Đã đăng nhập Vexon',
  loggedOut: 'Đã đăng xuất và xóa thông tin Vexon trong ~/.vexon',
  notSignedIn: 'Chưa đăng nhập Vexon. Chạy vexon hoặc vexon login.',
  invalidKey: 'API key không hợp lệ',
  gatewayOnline: 'Gateway đang hoạt động',
  gatewayOffline: 'Không kết nối được Vexon Gateway',
  cancelled: 'Đã hủy thao tác.',
  updateAvailable: 'Có phiên bản mới trên npm',
  upToDate: 'Bạn đang dùng phiên bản mới nhất',
  noModelsSynced: 'Chưa có model Vexon nào được đồng bộ. Chạy vexon sync hoặc vexon login.',
};

const EN: Messages = {
  loginPromptIntro: 'Sign in with your Vexon email and 6-digit OTP to start coding.',
  emailPrompt: 'Enter your Vexon email',
  emailInvalid: 'Enter a valid email address',
  sendingOtp: 'Sending 6-digit OTP...',
  otpSent: 'OTP sent to',
  otpPrompt: 'Enter 6-digit OTP code',
  otpInvalid: 'OTP must be 6 digits',
  verifyingOtp: 'Verifying OTP...',
  syncingModels: 'Syncing models from Vexon Gateway...',
  signedIn: 'Signed in to Vexon',
  loggedOut: 'Signed out and removed Vexon credentials from ~/.vexon',
  notSignedIn: 'Not signed in to Vexon. Run vexon or vexon login.',
  invalidKey: 'Invalid API key',
  gatewayOnline: 'Gateway reachable',
  gatewayOffline: 'Could not reach Vexon Gateway',
  cancelled: 'Operation cancelled.',
  updateAvailable: 'A newer version is available on npm',
  upToDate: 'You are on the latest version',
  noModelsSynced: 'No Vexon models synced yet. Run vexon sync or vexon login.',
};

export function getMessages(lang: Lang): Messages {
  return lang === 'en' ? EN : VI;
}
