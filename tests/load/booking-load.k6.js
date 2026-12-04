import http from 'k6/http';
import { check, sleep } from 'k6';

export const options = {
  scenarios: {
    browse_and_quote: {
      executor: 'ramping-vus',
      startVUs: 10,
      stages: [
        { duration: '30s', target: 100 },
        { duration: '1m', target: 200 },
        { duration: '30s', target: 0 },
      ],
    },
  },
  thresholds: {
    http_req_duration: ['p(95)<500'],
    http_req_failed: ['rate<0.02'],
  },
};

const BASE_URL = __ENV.API_URL || 'http://localhost:4000/api';

export default function () {
  const modelsRes = http.get(`${BASE_URL}/models?startDate=2026-08-10&startShift=MORNING&days=1.5`);
  check(modelsRes, { 'models 200': (r) => r.status === 200 });

  const quotePayload = JSON.stringify({
    items: [{ modelId: 1, qty: 1 }],
    startDate: '2026-08-10',
    startShift: 'MORNING',
    slotCount: 3,
    depositOnlineRatio: 0.5,
    fulfillmentPickup: 'STORE_PICKUP',
    fulfillmentReturn: 'STORE_PICKUP',
  });
  const quoteRes = http.post(`${BASE_URL}/pricing/quote`, quotePayload, {
    headers: { 'Content-Type': 'application/json' },
  });
  check(quoteRes, { 'quote 200/201': (r) => r.status === 200 || r.status === 201 });

  sleep(0.5);
}
