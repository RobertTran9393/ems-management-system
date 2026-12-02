import { prisma } from './prisma';

export interface VietQrConfig {
  bankId: string;
  bankName: string;
  accountNo: string;
  accountName: string;
}

export async function getVietQrConfig(): Promise<VietQrConfig> {
  const configs = await prisma.systemConfig.findMany({
    where: {
      key: { in: ['VIETQR_BANK_ID', 'VIETQR_BANK_NAME', 'VIETQR_ACCOUNT_NO', 'VIETQR_ACCOUNT_NAME'] },
    },
  });

  const getVal = (key: string, fallback: string) => {
    const found = configs.find((c) => c.key === key);
    return found && found.value.trim() ? found.value.trim() : fallback;
  };

  return {
    bankId: getVal('VIETQR_BANK_ID', process.env.VIETQR_BANK_ID || '970422'),
    bankName: getVal('VIETQR_BANK_NAME', process.env.VIETQR_BANK_NAME || 'MB Bank'),
    accountNo: getVal('VIETQR_ACCOUNT_NO', process.env.VIETQR_ACCOUNT_NO || '123456789'),
    accountName: getVal('VIETQR_ACCOUNT_NAME', process.env.VIETQR_ACCOUNT_NAME || 'TRUNG TAM TOAN TRI TUE SBR'),
  };
}

export function buildVietQrUrl(cfg: VietQrConfig, amount: number, addInfo: string): string {
  return `https://api.vietqr.io/image/${cfg.bankId}-${cfg.accountNo}-compact2.png?amount=${Math.round(amount)}&addInfo=${encodeURIComponent(addInfo)}&accountName=${encodeURIComponent(cfg.accountName)}`;
}
