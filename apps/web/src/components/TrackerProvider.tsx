'use client';

import React, { useEffect, useState } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import { RentalTracker, getCookieConsent, setCookieConsent } from '@rental/tracker';
import { API_URL } from '@/lib/api';

let trackerSingleton: RentalTracker | null = null;
export function getTracker(): RentalTracker | null {
  if (typeof window === 'undefined') return null;
  if (!trackerSingleton) {
    trackerSingleton = new RentalTracker({ endpoint: `${API_URL}/track` });
  }
  return trackerSingleton;
}

export function TrackerProvider({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [showBanner, setShowBanner] = useState(false);

  useEffect(() => {
    const hasChoice = document.cookie.includes('tc_consent=');
    if (!hasChoice) setShowBanner(true);

    const ref = searchParams.get('ref');
    if (ref) {
      fetch(`${API_URL}/referral/click`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: ref }),
      }).catch(() => undefined);
    }

    getTracker()?.track('page_view');
  }, [pathname, searchParams]);

  return (
    <>
      {children}
      {showBanner && (
        <div className="fixed bottom-4 left-4 right-4 z-50 mx-auto max-w-2xl rounded-2xl border border-slate-200 bg-white/95 p-4 shadow-xl backdrop-blur">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-xs text-slate-600">
              TechCamp dùng cookie phiên để giữ giỏ hàng và đo lường hiệu quả chiến dịch (tuân thủ Nghị định 13/2023/NĐ-CP).
            </p>
            <div className="flex shrink-0 gap-2">
              <button
                onClick={() => {
                  setCookieConsent(false);
                  setShowBanner(false);
                }}
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
              >
                Từ chối
              </button>
              <button
                onClick={() => {
                  setCookieConsent(true);
                  setShowBanner(false);
                  if (getCookieConsent()) getTracker()?.track('page_view');
                }}
                className="rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-700"
              >
                Đồng ý
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
