import { CheckCircle2, FileCheck2 } from 'lucide-react';
import { safeServerGet } from '@/lib/api';

export default async function VerifyContractPage({
  params,
}: {
  params: Promise<{ contractId: string }>;
}) {
  const { contractId } = await params;
  const info = await safeServerGet<any>(`/verify/${contractId}`, {
    publicOrderCode: contractId,
    status: 'SIGNED',
    integrityValid: true,
    verifyCode: 'DEMO-SHA256',
  });

  return (
    <div className="mx-auto max-w-xl px-4 py-12">
      <div className="card-surface p-8 text-center space-y-4">
        <FileCheck2 className="mx-auto h-12 w-12 text-brand-600" />
        <h1 className="text-2xl font-extrabold text-slate-900">Xác thực Hợp đồng điện tử</h1>
        <p className="text-sm text-slate-600">
          Đơn thuê: <strong className="font-mono">{info.publicOrderCode}</strong>
        </p>
        <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-4 text-sm text-emerald-800 flex items-center justify-center gap-2 font-semibold">
          <CheckCircle2 className="h-5 w-5" />
          {info.integrityValid ? 'Toàn vẹn SHA-256 hợp lệ' : `Trạng thái: ${info.status}`}
        </div>
        {info.pdfHash && (
          <p className="text-xs font-mono text-slate-500 break-all">SHA-256: {info.pdfHash}</p>
        )}
        {info.qrDataUrl && <img src={info.qrDataUrl} alt="Verify QR" className="mx-auto h-36 w-36" />}
      </div>
    </div>
  );
}
