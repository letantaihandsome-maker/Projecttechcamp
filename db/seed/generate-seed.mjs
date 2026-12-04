import crypto from 'node:crypto';
import pg from 'pg';
import argon2 from 'argon2';
import {
  calculateRentalQuote,
  dateShiftToSlot,
  getRentalWindow,
} from '../../packages/shared/dist/index.js';

// Deterministic Mulberry32 PRNG (seed = 20260601)
function createRng(seed = 20260601) {
  let state = seed >>> 0;
  return () => {
    state |= 0;
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const rng = createRng(20260601);
const randInt = (min, max) => Math.floor(rng() * (max - min + 1)) + min;
const pick = (arr) => arr[Math.floor(rng() * arr.length)];
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

const HCMC_DISTRICTS = [
  { name: 'Quận 1', lat: 10.7769, lng: 106.7009, weight: 18 },
  { name: 'Quận 3', lat: 10.7843, lng: 106.6844, weight: 14 },
  { name: 'Bình Thạnh', lat: 10.8106, lng: 106.7091, weight: 15 },
  { name: 'Phú Nhuận', lat: 10.7992, lng: 106.6803, weight: 11 },
  { name: 'Quận 7', lat: 10.7340, lng: 106.7218, weight: 12 },
  { name: 'TP. Thủ Đức', lat: 10.8494, lng: 106.7537, weight: 12 },
  { name: 'Quận 10', lat: 10.7746, lng: 106.6675, weight: 10 },
  { name: 'Tân Bình', lat: 10.8015, lng: 106.6526, weight: 8 },
];

const CATEGORIES = [
  { name: 'Máy ảnh', slug: 'may-anh', models: 10, unitsPerModel: 4, dayRange: [250000, 600000], minSlots: 2, buffer: 1 },
  { name: 'Ống kính', slug: 'ong-kinh', models: 12, unitsPerModel: 4, dayRange: [120000, 350000], minSlots: 2, buffer: 1 },
  { name: 'Drone và flycam', slug: 'drone-flycam', models: 6, unitsPerModel: 3, dayRange: [400000, 900000], minSlots: 2, buffer: 1 },
  { name: 'Gimbal, phụ kiện quay', slug: 'gimbal-phu-kien', models: 8, unitsPerModel: 3, dayRange: [80000, 250000], minSlots: 1, buffer: 0 },
  { name: 'Laptop, máy tính bảng', slug: 'laptop-tablet', models: 6, unitsPerModel: 3, dayRange: [200000, 450000], minSlots: 2, buffer: 1 },
  { name: 'Lều, túi ngủ', slug: 'leu-tui-ngu', models: 12, unitsPerModel: 4, dayRange: [60000, 200000], minSlots: 2, buffer: 1 },
  { name: 'Balo, đồ trekking', slug: 'balo-trekking', models: 10, unitsPerModel: 4, dayRange: [40000, 120000], minSlots: 1, buffer: 0 },
  { name: 'Bếp, dụng cụ nấu', slug: 'bep-dung-cu', models: 8, unitsPerModel: 3, dayRange: [30000, 100000], minSlots: 1, buffer: 0 },
];

const FEATURED_MODEL_NAMES = {
  'may-anh': [
    ['Sony A7 III', 'Sony', 450000, 5000000],
    ['Sony A7 IV', 'Sony', 580000, 7000000],
    ['Sony ZV-E10', 'Sony', 280000, 3000000],
    ['Canon EOS R6 II', 'Canon', 550000, 6500000],
    ['Canon EOS R50', 'Canon', 260000, 2800000],
    ['Fujifilm X-T5', 'Fujifilm', 480000, 5500000],
    ['Fujifilm X-S20', 'Fujifilm', 380000, 4000000],
    ['Nikon Z6 II', 'Nikon', 420000, 5000000],
    ['GoPro Hero 12 Black', 'GoPro', 250000, 2000000],
    ['DJI Osmo Pocket 3', 'DJI', 320000, 3000000],
  ],
  'ong-kinh': [
    ['Sony FE 24-70mm f/2.8 GM II', 'Sony', 350000, 4500000],
    ['Sony FE 35mm f/1.4 GM', 'Sony', 280000, 3500000],
    ['Sony FE 85mm f/1.8', 'Sony', 160000, 1800000],
    ['Sigma 24-70mm f/2.8 DG DN Art', 'Sigma', 240000, 2800000],
    ['Tamron 28-75mm f/2.8 G2', 'Tamron', 200000, 2400000],
    ['Canon RF 24-70mm f/2.8L', 'Canon', 340000, 4200000],
    ['Canon RF 50mm f/1.8 STM', 'Canon', 120000, 1000000],
    ['Fujifilm XF 16-55mm f/2.8', 'Fujifilm', 220000, 2500000],
    ['Fujifilm XF 35mm f/1.4 R', 'Fujifilm', 150000, 1600000],
    ['Sony FE 70-200mm f/2.8 GM', 'Sony', 350000, 4800000],
    ['Sony E 11mm f/1.8', 'Sony', 140000, 1500000],
    ['Nikon Z 24-120mm f/4 S', 'Nikon', 230000, 2600000],
  ],
  'drone-flycam': [
    ['DJI Mini 4 Pro Fly More', 'DJI', 450000, 4500000],
    ['DJI Air 3 Fly More', 'DJI', 650000, 6500000],
    ['DJI Mavic 3 Classic', 'DJI', 850000, 9000000],
    ['DJI Avata 2 FPV Combo', 'DJI', 600000, 5500000],
    ['DJI Mini 3 Pro', 'DJI', 400000, 3800000],
    ['DJI Inspire 2 Pro', 'DJI', 900000, 10000000],
  ],
  'gimbal-phu-kien': [
    ['DJI RS 4 Pro Gimbal', 'DJI', 240000, 2000000],
    ['DJI RS 3 Mini', 'DJI', 150000, 1200000],
    ['Rode Wireless Pro Mic', 'Rode', 160000, 1500000],
    ['DJI Mic 2 (2 TX + 1 RX)', 'DJI', 180000, 1600000],
    ['Peak Design Travel Tripod', 'Peak Design', 120000, 1000000],
    ['Aputure Amaran 60d S LED', 'Aputure', 200000, 1800000],
    ['Thẻ nhớ CFexpress Type A 160GB', 'Sony', 90000, 800000],
    ['Pin dự phòng V-Mount 99Wh', 'SmallRig', 110000, 900000],
  ],
  'laptop-tablet': [
    ['MacBook Pro 14 M3 Pro', 'Apple', 450000, 6000000],
    ['MacBook Air 15 M3', 'Apple', 320000, 4500000],
    ['iPad Pro 12.9 M2 + Pencil', 'Apple', 280000, 3500000],
    ['Dell XPS 15 OLED', 'Dell', 380000, 5000000],
    ['ASUS ROG Zephyrus G14', 'ASUS', 400000, 5000000],
    ['Lenovo ThinkPad X1 Carbon', 'Lenovo', 250000, 3200000],
  ],
  'leu-tui-ngu': [
    ['Lều Glamping 4 người Naturehike Village 6', 'Naturehike', 200000, 1200000],
    ['Lều 2 người Naturehike Cloud Up 2', 'Naturehike', 110000, 600000],
    ['Lều 4 người Coleman Sundome', 'Coleman', 140000, 800000],
    ['Lều 6 người gia đình Decathlon Arpenaz', 'Decathlon', 180000, 1000000],
    ['Túi ngủ lông vũ -5°C Naturehike', 'Naturehike', 80000, 400000],
    ['Túi ngủ du lịch 10°C gọn nhẹ', 'Naturehike', 60000, 300000],
    ['Đệm hơi tự bơm đôi 10cm', 'Naturehike', 90000, 500000],
    ['Tăng che nắng mưa 4x5m kèm cọc', 'Blackdog', 85000, 450000],
    ['Bàn ghế xếp gọn Camping Combo 4 ghế', 'Blackdog', 120000, 600000],
    ['Đèn lều pin sạc Warm Light 1000lm', 'Barebones', 65000, 350000],
    ['Bạt lót cách nhiệt chống ẩm', 'Naturehike', 60000, 200000],
    ['Võng dã ngoại kèm màn chống muỗi', 'Ticket To The Moon', 70000, 350000],
  ],
  'balo-trekking': [
    ['Balo Trekking Osprey Atmos AG 65L', 'Osprey', 120000, 1000000],
    ['Balo Gregory Baltoro 75L', 'Gregory', 120000, 1000000],
    ['Balo Decathlon Forclaz 50L', 'Decathlon', 75000, 500000],
    ['Gậy leo núi Carbon gấp gọn (cặp)', 'Naturehike', 50000, 300000],
    ['Đèn pin đội đầu Nitecore NU33', 'Nitecore', 45000, 300000],
    ['Túi chống nước 20L đi biển/thác', 'Sea to Summit', 40000, 200000],
    ['Áo mưa bộ trekking chống thấm', 'Decathlon', 45000, 250000],
    ['Bình giữ nhiệt Stanley 1L', 'Stanley', 50000, 300000],
    ['Giày bọc chống vắt & gaiter', 'Naturehike', 40000, 150000],
    ['Trạm sạc di động EcoFlow River 2', 'EcoFlow', 120000, 1200000],
  ],
  'bep-dung-cu': [
    ['Bếp gas mini chống gió Snow Peak', 'Snow Peak', 70000, 400000],
    ['Bếp nướng BBQ gấp gọn inox', 'Blackdog', 90000, 500000],
    ['Bộ nồi chảo dã ngoại 4 món', 'Fire-Maple', 60000, 300000],
    ['Bếp cồn/gas siêu nhẹ Trekking', 'MSR', 55000, 350000],
    ['Thùng giữ lạnh Igloo 28L', 'Igloo', 80000, 450000],
    ['Bộ pha cà phê Pour-over Camping', 'Timemore', 100000, 600000],
    ['Ấm đun nước inox 1.2L', 'Fire-Maple', 35000, 200000],
    ['Bộ dao thớt muỗng nĩa gấp gọn', 'Naturehike', 30000, 150000],
  ],
};

function slugify(str) {
  return str
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

const CHANNEL_WEIGHTS = [
  { source: 'google', medium: 'organic', campaign: 'seo_destination', weight: 30, convRate: 0.034 },
  { source: 'direct', medium: 'none', campaign: null, weight: 18, convRate: 0.038 },
  { source: 'facebook', medium: 'paid_social', campaign: 'dalat_thang12', weight: 20, convRate: 0.021 },
  { source: 'tiktok', medium: 'social', campaign: 'flycam_review', weight: 9, convRate: 0.016 },
  { source: 'zalo', medium: 'referral', campaign: 'nhom_phuot', weight: 8, convRate: 0.055 },
  { source: 'email', medium: 'crm', campaign: 'winback_q3', weight: 7, convRate: 0.065 },
  { source: 'affiliate', medium: 'referral_link', campaign: 'kol_travel', weight: 8, convRate: 0.048 },
];

function weightedPick(items) {
  const total = items.reduce((s, i) => s + i.weight, 0);
  let r = rng() * total;
  for (const item of items) {
    r -= item.weight;
    if (r <= 0) return item;
  }
  return items[items.length - 1];
}

function addDaysIso(dateStr, days) {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

async function main() {
  const connectionString =
    process.env.DATABASE_URL ||
    'postgresql://postgres:postgres_dev_password@localhost:5432/rental_ecommerce';

  const pool = new pg.Pool({ connectionString });
  const client = await pool.connect();

  try {
    await client.query('BEGIN');
    await client.query("SELECT set_config('app.current_role', 'SYSTEM', true)");

    const existingCount = await client.query('SELECT count(*)::int AS cnt FROM product_model');
    if (existingCount.rows[0].cnt > 0) {
      console.log('[db:seed] Database already seeded. Skipping duplicate seed.');
      await client.query('COMMIT');
      return;
    }

    console.log('[db:seed] Hashing demo credentials with Argon2id...');
    const staffPasswordHash = await argon2.hash('TechCamp@2026!', {
      type: argon2.argon2id,
      memoryCost: 65536,
      timeCost: 3,
      parallelism: 4,
    });
    const customerPasswordHash = await argon2.hash('Customer@2026!', {
      type: argon2.argon2id,
      memoryCost: 65536,
      timeCost: 3,
      parallelism: 4,
    });

    // 1. Seed Staff Users (2 active Admins so min_active_admin=2 rule works cleanly!)
    const staffDefs = [
      { email: 'admin@techcamp.vn', name: 'Nguyễn Quản Trị', phone: '0901000001', role: 'ADMIN', code: 'NV-ADM-01' },
      { email: 'admin2@techcamp.vn', name: 'Trần Bảo Trì', phone: '0901000002', role: 'ADMIN', code: 'NV-ADM-02' },
      { email: 'owner@techcamp.vn', name: 'Lê Chủ Cửa Hàng', phone: '0901000003', role: 'OWNER', code: 'NV-OWN-01' },
      { email: 'cskh@techcamp.vn', name: 'Phạm Chăm Sóc', phone: '0901000004', role: 'CSKH', code: 'NV-CSK-01' },
      { email: 'shipper@techcamp.vn', name: 'Hoàng Giao Nhận', phone: '0901000005', role: 'SHIPPER', code: 'NV-SHP-01' },
    ];
    const staffIds = {};
    for (const s of staffDefs) {
      const res = await client.query(
        `INSERT INTO app_user(user_type, email, password_hash, email_verified, full_name, phone, role, branch_id, status)
         VALUES ('EMPLOYEE', $1, $2, true, $3, $4, $5, 1, 'ACTIVE') RETURNING id`,
        [s.email, staffPasswordHash, s.name, s.phone, s.role],
      );
      const uid = res.rows[0].id;
      staffIds[s.role] = uid;
      await client.query(`INSERT INTO employee(user_id, employee_code, is_active) VALUES ($1, $2, true)`, [uid, s.code]);
    }
    for (const s of staffDefs) {
      await client.query(
        `INSERT INTO role_assignment(employee_id, role_name, assigned_by) VALUES ($1, $2, $3)`,
        [staffIds[s.role], s.role, staffIds.ADMIN],
      );
    }

    // 2. Seed 180 Customers (62% first-time, 38% returning)
    const firstNames = ['An', 'Bình', 'Châu', 'Dũng', 'Giang', 'Hà', 'Huy', 'Khánh', 'Linh', 'Minh', 'Nam', 'Ngọc', 'Phương', 'Quân', 'Thảo', 'Trang', 'Tuấn', 'Vy'];
    const lastNames = ['Nguyễn', 'Trần', 'Lê', 'Phạm', 'Hoàng', 'Huỳnh', 'Phan', 'Vũ', 'Đặng', 'Bùi', 'Đỗ', 'Hồ'];
    const customerIds = [];
    const returningCut = Math.round(180 * 0.62); // first 112 new, remaining 68 returning
    for (let i = 1; i <= 180; i++) {
      const fullName = `${pick(lastNames)} ${pick(firstNames)} ${i}`;
      const email = i === 1 ? 'khach@techcamp.vn' : `khach${i}@example.com`;
      const phone = `09${String(10000000 + i * 719).slice(0, 8)}`;
      const district = weightedPick(HCMC_DISTRICTS).name;
      const uRes = await client.query(
        `INSERT INTO app_user(user_type, email, password_hash, email_verified, full_name, phone, role, branch_id, status)
         VALUES ('CUSTOMER', $1, $2, true, $3, $4, 'CUSTOMER', 1, 'ACTIVE') RETURNING id`,
        [email, customerPasswordHash, fullName, phone],
      );
      const cid = uRes.rows[0].id;
      customerIds.push(cid);
      const segment = i <= returningCut ? 'NEW' : 'RETURNING';
      const dobYear = randInt(1986, 2005);
      await client.query(
        `INSERT INTO customer(user_id, dob, district, customer_segment, refund_bank_name, refund_bank_account, refund_bank_holder, kyc_status)
         VALUES ($1, $2, $3, $4, 'Vietcombank', $5, $6, 'VERIFIED')`,
        [cid, `${dobYear}-${String(randInt(1, 12)).padStart(2, '0')}-${String(randInt(1, 28)).padStart(2, '0')}`, district, segment, `007100${String(100000 + i)}`, fullName.toUpperCase()],
      );
      await client.query(
        `INSERT INTO kyc_record(customer_id, id_number_enc, id_number_masked, ocr_full_name, front_image_url, back_image_url, selfie_url, face_score, provider_ref, status)
         VALUES ($1, $2, $3, $4, '/uploads/kyc/demo-front.jpg', '/uploads/kyc/demo-back.jpg', '/uploads/kyc/demo-selfie.jpg', 0.9450, $5, 'VERIFIED')`,
        [cid, sha256(`07909${i}`), `079****${String(100 + i).slice(-3)}`, fullName, `EKYC-SEED-${i}`],
      );
      await client.query(`INSERT INTO loyalty_account(customer_id, points) VALUES ($1, $2)`, [cid, randInt(0, 500)]);
    }

    // Referral links for 25 customers
    const referralLinks = [];
    for (let i = 0; i < 25; i++) {
      const code = `REF${String(10000 + i * 37).slice(0, 5)}`;
      const rRes = await client.query(
        `INSERT INTO referral_link(code, owner_customer_id) VALUES ($1, $2) RETURNING id, code`,
        [code, customerIds[i]],
      );
      referralLinks.push(rRes.rows[0]);
    }

    // 3. Seed 8 Categories, 72 Models, 260 Units
    const models = []; // { id, categorySlug, name, dayPrice, halfPrice, weekPrice, deposit, minSlots, bufferSlots, units: [] }
    let unitSeq = 1;
    let modelIdx = 0;
    for (let cIdx = 0; cIdx < CATEGORIES.length; cIdx++) {
      const cat = CATEGORIES[cIdx];
      const catRes = await client.query(
        `INSERT INTO category(name, slug, sort_order) VALUES ($1, $2, $3) RETURNING id`,
        [cat.name, cat.slug, cIdx + 1],
      );
      const catId = catRes.rows[0].id;
      const defs = FEATURED_MODEL_NAMES[cat.slug];

      // Target total units = 260 per Mục 3.7.2: distribute precisely by category
      const targetCategoryUnits = {
        'may-anh': 40,
        'ong-kinh': 48,
        'drone-flycam': 18,
        'gimbal-phu-kien': 24,
        'laptop-tablet': 18,
        'leu-tui-ngu': 48,
        'balo-trekking': 36,
        'bep-dung-cu': 28,
      }[cat.slug];

      const catModelCount = defs.length;
      const baseUnits = Math.floor(targetCategoryUnits / catModelCount);
      let extraUnits = targetCategoryUnits % catModelCount;

      for (const [mName, brand, dayPrice, depositAmount] of defs) {
        modelIdx++;
        const slug = `thue-${slugify(mName)}`;
        const sku = `SKU-${String(modelIdx).padStart(3, '0')}`;
        const halfPrice = Math.round(dayPrice * 0.6);
        const weekPrice = Math.round(dayPrice * 5);
        const assetValue = depositAmount * 2;
        const mRes = await client.query(
          `INSERT INTO product_model(
             category_id, sku, name, brand, slug, description, specs_json, accessories_json,
             asset_value, deposit_amount, buffer_slots, min_slots, image_url, seo_title, seo_description
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15) RETURNING id`,
          [
            catId,
            sku,
            mName,
            brand,
            slug,
            `Dịch vụ cho thuê ${mName} chính hãng tại TP.HCM. Kiểm tra kỹ thuật trước bàn giao, đầy đủ phụ kiện đi kèm, đặt lịch theo ca linh hoạt.`,
            JSON.stringify({ thương_hiệu: brand, danh_mục: cat.name, bảo_hành: 'Kiểm tra trước giao' }),
            JSON.stringify(['Túi đựng chống sốc', 'Pin/phụ kiện tiêu chuẩn', 'Hướng dẫn sử dụng']),
            assetValue,
            depositAmount,
            cat.buffer,
            cat.minSlots,
            `/images/models/${cat.slug}.svg`,
            `Thuê ${mName} giá từ ${(dayPrice / 1000).toFixed(0)}k/ngày | TechCamp`,
            `Cho thuê ${mName} theo ca/ngày/tuần, cọc ${(depositAmount / 1000).toFixed(0)}k, giao tận nơi TP.HCM hoặc nhận tại Quận 1.`,
          ],
        );
        const modelId = mRes.rows[0].id;
        await client.query(
          `INSERT INTO price_rule(model_id, price_day, price_half_day, price_week, effective_from)
           VALUES ($1, $2, $3, $4, '2026-01-01T00:00:00Z')`,
          [modelId, dayPrice, halfPrice, weekPrice],
        );

        const unitCount = baseUnits + (extraUnits > 0 ? 1 : 0);
        if (extraUnits > 0) extraUnits--;
        const unitIds = [];
        for (let u = 0; u < unitCount; u++) {
          const serial = `SN-${sku}-${String(u + 1).padStart(2, '0')}`;
          const barcode = `TC${String(unitSeq++).padStart(6, '0')}`;
          const purchaseCost = Math.round(assetValue * 0.78);
          const uRes = await client.query(
            `INSERT INTO asset_unit(model_id, branch_id, serial, barcode, status, purchase_date, purchase_cost)
             VALUES ($1, 1, $2, $3, 'AVAILABLE', '2026-03-15', $4) RETURNING id`,
            [modelId, serial, barcode, purchaseCost],
          );
          unitIds.push(uRes.rows[0].id);
        }

        models.push({
          id: modelId,
          categoryId: catId,
          categorySlug: cat.slug,
          name: mName,
          dayPrice,
          halfPrice,
          weekPrice,
          depositAmount,
          minSlots: cat.minSlots,
          bufferSlots: cat.buffer,
          units: unitIds,
        });
      }
    }

    // Repair price list, seasonal surcharges, combos, vouchers, flash sales, landing pages
    await client.query(`
      INSERT INTO repair_price_list(item_name, ref_price) VALUES
        ('Trầy xước nhẹ thân vỏ / ống kính', 300000),
        ('Hỏng / mất pin hoặc sạc đi kèm', 450000),
        ('Vỡ filter / kính bảo vệ', 500000),
        ('Vào nước / ẩm mốc cảm biến', 2500000),
        ('Hỏng gimbal / cánh drone', 1500000),
        ('Rách vải lều / gãy cọc lều', 350000);
    `);

    await client.query(`
      INSERT INTO season_surcharge(name, from_date, to_date, percent) VALUES
        ('Lễ Quốc Khánh 2/9', '2026-08-30', '2026-09-03', 15),
        ('Cao điểm hè tháng 7', '2026-07-10', '2026-07-25', 10);
    `);

    // 6 Combos
    const comboDefs = [
      { slug: 'combo-da-lat-nhiep-anh', name: 'Combo Săn Mây Đà Lạt (A7 III + 24-70mm GM II + Tripod)', price: 780000, modelNames: ['Sony A7 III', 'Sony FE 24-70mm f/2.8 GM II', 'Peak Design Travel Tripod'] },
      { slug: 'combo-camping-4-nguoi', name: 'Combo Cắm Trại 4 Người (Lều Village 6 + Bàn ghế + Đèn + Bếp)', price: 390000, modelNames: ['Lều Glamping 4 người Naturehike Village 6', 'Bàn ghế xếp gọn Camping Combo 4 ghế', 'Đèn lều pin sạc Warm Light 1000lm', 'Bếp gas mini chống gió Snow Peak'] },
      { slug: 'combo-flycam-phu-quoc', name: 'Combo Quay Biển Phú Quốc (DJI Air 3 + GoPro 12 + EcoFlow)', price: 920000, modelNames: ['DJI Air 3 Fly More', 'GoPro Hero 12 Black', 'Trạm sạc di động EcoFlow River 2'] },
      { slug: 'combo-vlog-du-lich', name: 'Combo Vlog Gọn Nhẹ (ZV-E10 + DJI Mic 2 + RS 3 Mini)', price: 520000, modelNames: ['Sony ZV-E10', 'DJI Mic 2 (2 TX + 1 RX)', 'DJI RS 3 Mini'] },
      { slug: 'combo-trekking-2-nguoi', name: 'Combo Trekking 2 Người (Lều Cloud Up 2 + 2 Túi ngủ + Đèn)', price: 240000, modelNames: ['Lều 2 người Naturehike Cloud Up 2', 'Túi ngủ lông vũ -5°C Naturehike', 'Đèn pin đội đầu Nitecore NU33'] },
      { slug: 'combo-su-kien-chuyen-nghiep', name: 'Combo Quay Sự Kiện (A7 IV + 70-200mm GM + RS 4 Pro + Đèn LED)', price: 1180000, modelNames: ['Sony A7 IV', 'Sony FE 70-200mm f/2.8 GM', 'DJI RS 4 Pro Gimbal', 'Aputure Amaran 60d S LED'] },
    ];
    for (const c of comboDefs) {
      const cRes = await client.query(
        `INSERT INTO combo(slug, name, description, combo_price, discount_percent) VALUES ($1, $2, $3, $4, 15) RETURNING id`,
        [c.slug, c.name, `Gói thuê tiết kiệm 15% cho ${c.name}`, c.price],
      );
      for (const mn of c.modelNames) {
        const m = models.find((x) => x.name === mn);
        if (m) {
          await client.query(`INSERT INTO combo_item(combo_id, model_id, quantity) VALUES ($1, $2, 1)`, [cRes.rows[0].id, m.id]);
        }
      }
    }

    // 12 Vouchers
    const voucherDefs = [
      ['DALAT15', 'PERCENT', 15, 250000, 300000, 500],
      ['WELCOME10', 'PERCENT', 10, 150000, 200000, 1000],
      ['CAMPING50K', 'FIXED_AMOUNT', 50000, null, 250000, 300],
      ['FLYCAM100K', 'FIXED_AMOUNT', 100000, null, 600000, 200],
      ['ZALOVIP', 'PERCENT', 12, 200000, 300000, 250],
      ['FBDALAT', 'PERCENT', 15, 300000, 400000, 400],
      ['WEEKEND10', 'PERCENT', 10, 180000, 300000, 300],
      ['TREKKING30K', 'FIXED_AMOUNT', 30000, null, 150000, 250],
      ['TIKTOK8', 'PERCENT', 8, 120000, 200000, 300],
      ['LOYALTY100K', 'FIXED_AMOUNT', 100000, null, 500000, 150],
      ['QUOCKHANH20', 'PERCENT', 20, 350000, 500000, 150],
      ['EXPIRED99', 'PERCENT', 50, 500000, 100000, 50],
    ];
    const voucherIds = [];
    for (const [code, type, val, maxDisc, minOrd, maxUses] of voucherDefs) {
      const validTo = code === 'EXPIRED99' ? '2026-05-01T00:00:00Z' : '2027-12-31T23:59:59Z';
      const vRes = await client.query(
        `INSERT INTO voucher(code, discount_type, value, max_discount_amount, min_order_amount, valid_from, valid_to, max_uses)
         VALUES ($1, $2, $3, $4, $5, '2026-05-01T00:00:00Z', $6, $7) RETURNING id, code, discount_type, value, max_discount_amount, min_order_amount`,
        [code, type, val, maxDisc, minOrd, validTo, maxUses],
      );
      if (code !== 'EXPIRED99') voucherIds.push(vRes.rows[0]);
    }

    // 3 Flash sales
    for (let i = 0; i < 3; i++) {
      const m = models[i * 5];
      await client.query(
        `INSERT INTO flash_sale(name, model_id, sale_day_price, start_at, end_at, quota, sold)
         VALUES ($1, $2, $3, now() - interval '1 day', now() + interval '7 days', 20, 4)`,
        [`Flash Sale ${m.name}`, m.id, Math.round(m.dayPrice * 0.8)],
      );
    }

    // 4 SEO Landing pages
    const landingPages = [
      {
        slug: 'thue-may-anh-da-lat',
        title: 'Thuê máy ảnh đi Đà Lạt giá tốt — Giao nội thành TP.HCM, đầy đủ phụ kiện',
        meta: 'Thuê máy ảnh Sony, Canon, Fujifilm mang đi Đà Lạt. Giá theo ca linh hoạt, gói tuần tiết kiệm, nhận tại Quận 1 hoặc giao tận nơi TP.HCM.',
        subtitle: 'Sẵn sàng cho chuyến săn mây Đà Lạt với Sony A7 III, ống kính góc rộng & combo tiết kiệm 15%.',
        md: 'Nhận thiết bị tại cửa hàng Quận 1 (hoặc giao tận nơi trong bán kính 10 km TP.HCM) trước chuyến đi Đà Lạt. Ưu đãi gói tuần chỉ bằng 5 ngày thuê.',
        faq: [
          { q: 'Khách đi Đà Lạt nhận máy ảnh ở đâu?', a: 'Quý khách nhận máy tại cửa hàng Quận 1, TP.HCM hoặc đặt giao tận nơi nội thành trước giờ khởi hành, sau đó mang theo suốt hành trình.' },
          { q: 'Thuê đi Đà Lạt 3-4 ngày có ưu đãi gì?', a: 'Áp dụng combo tiết kiệm 15% và mã FBDALAT / DALAT15 giảm thêm tối đa 300.000đ tiền thuê.' },
        ],
        modelIds: models.filter((m) => m.categorySlug === 'may-anh').slice(0, 4).map((m) => m.id),
      },
      {
        slug: 'thue-lieu-cam-trai-da-lat',
        title: 'Thuê lều cắm trại đi Đà Lạt, Hồ Trị An — Chống mưa tốt, gấp gọn',
        meta: 'Cho thuê lều glamping 4 người, lều 2 người, túi ngủ -5°C, bếp gas dã ngoại sạch sẽ, kiểm tra kỹ trước bàn giao.',
        subtitle: 'Đồ dã ngoại vệ sinh sạch sẽ sau mỗi đơn, đầy đủ cọc lều, dây chằng và đèn lều.',
        md: 'Lều Naturehike Village 6, Cloud Up 2, túi ngủ lông vũ giữ ấm -5°C phù hợp thời tiết se lạnh Đà Lạt và cắm trại cuối tuần.',
        faq: [
          { q: 'Lều có bị thấm nước khi mưa Đà Lạt không?', a: 'Tất cả lều đều đạt chuẩn chống nước PU3000mm trở lên và được kiểm tra đường ép seam sau mỗi lần trả.' },
        ],
        modelIds: models.filter((m) => m.categorySlug === 'leu-tui-ngu').slice(0, 4).map((m) => m.id),
      },
      {
        slug: 'thue-drone-quay-flycam-phu-quoc',
        title: 'Thuê Drone quay Flycam đi Phú Quốc, Nha Trang — Đủ 3 pin Fly More',
        meta: 'Thuê DJI Mini 4 Pro, DJI Air 3, Mavic 3 quay du lịch biển đảo. Kèm 3 pin, hub sạc và thẻ nhớ tốc độ cao.',
        subtitle: 'Ghi lại toàn cảnh biển xanh từ trên cao với flycam 4K nhỏ gọn dưới 249g hoặc Air 3 hai camera.',
        md: 'Tất cả drone đều kèm 3 pin Fly More Combo và cánh dự phòng. Hỗ trợ hướng dẫn bay cơ bản tại quầy khi nhận thiết bị.',
        faq: [
          { q: 'Thẻ nhớ và pin dự phòng có kèm sẵn không?', a: 'Có, mỗi bộ Flycam đều kèm 3 pin và thẻ nhớ 128GB chuẩn V30.' },
        ],
        modelIds: models.filter((m) => m.categorySlug === 'drone-flycam').slice(0, 4).map((m) => m.id),
      },
      {
        slug: 'thue-thiet-bi-su-kien',
        title: 'Thuê thiết bị quay chụp sự kiện, đám cưới, kỷ yếu tại TP.HCM',
        meta: 'Cho thuê máy ảnh full-frame, ống kính 70-200mm GM, gimbal RS4 Pro, micro không dây và đèn LED studio.',
        subtitle: 'Giải pháp thiết bị chuyên nghiệp cho ekip quay chụp sự kiện và doanh nghiệp tại TP.HCM.',
        md: 'Hỗ trợ thuê theo ca sáng/chiều (0.5 ngày) hoặc trọn ngày, xuất báo cáo đối soát chi tiết.',
        faq: [
          { q: 'Có thuê nửa ngày (1 ca) cho sự kiện buổi sáng không?', a: 'Có, giá nửa ngày bằng 60% giá ngày (07:00–12:00 hoặc 12:00–19:00) đối với thiết bị hỗ trợ tối thiểu 1 ca, hoặc 1 ngày cho máy ảnh.' },
        ],
        modelIds: models.filter((m) => m.categorySlug === 'gimbal-phu-kien').slice(0, 4).map((m) => m.id),
      },
    ];
    for (const lp of landingPages) {
      await client.query(
        `INSERT INTO landing_page(slug, title, meta_description, hero_subtitle, content_md, faq_json, featured_model_ids)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [lp.slug, lp.title, lp.meta, lp.subtitle, lp.md, JSON.stringify(lp.faq), JSON.stringify(lp.modelIds)],
      );
    }

    // 4. Generate 480 Rental Orders across 2026-06-01 .. 2026-11-30 matching Mục 3.7.2 distribution
    // Status counts exact target:
    // COMPLETED clean: 351, COMPLETED damaged: 27, CANCELLED: 38, LATE_CANCEL: 10, NO_SHOW: 4,
    // CONFIRMED: 24, IN_RENTAL: 12, OVERDUE: 6, DISPUTE: 3, EXPIRED: 5 => Total = 480
    const statusPlan = [
      ...Array(351).fill('COMPLETED_CLEAN'),
      ...Array(27).fill('COMPLETED_DAMAGED'),
      ...Array(38).fill('CANCELLED'),
      ...Array(10).fill('LATE_CANCEL'),
      ...Array(4).fill('NO_SHOW'),
      ...Array(24).fill('CONFIRMED'),
      ...Array(12).fill('IN_RENTAL'),
      ...Array(6).fill('OVERDUE'),
      ...Array(3).fill('DISPUTE'),
      ...Array(5).fill('EXPIRED'),
    ];
    // Shuffle deterministically
    for (let i = statusPlan.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [statusPlan[i], statusPlan[j]] = [statusPlan[j], statusPlan[i]];
    }

    const monthlyTargets = [
      { monthStart: '2026-06-01', days: 30, count: 70 },
      { monthStart: '2026-07-01', days: 31, count: 78 },
      { monthStart: '2026-08-01', days: 31, count: 92 },
      { monthStart: '2026-09-01', days: 30, count: 88 },
      { monthStart: '2026-10-01', days: 31, count: 72 },
      { monthStart: '2026-11-01', days: 30, count: 80 },
    ];
    const orderDates = [];
    for (const mt of monthlyTargets) {
      for (let i = 0; i < mt.count; i++) {
        const dayOffset = randInt(0, mt.days - 1);
        orderDates.push(addDaysIso(mt.monthStart, dayOffset));
      }
    }
    orderDates.sort();

    // Track unit occupied slot intervals in memory so seed creates 0 overlaps
    const unitOccupied = new Map(); // unitId -> Array<[start, end)>
    const canOccupy = (unitId, s, e) => {
      const list = unitOccupied.get(unitId) || [];
      return !list.some(([a, b]) => s < b && a < e);
    };
    const markOccupy = (unitId, s, e) => {
      const list = unitOccupied.get(unitId) || [];
      list.push([s, e]);
      unitOccupied.set(unitId, list);
    };

    const durationChoices = [2, 2, 2, 2, 3, 4, 4, 6, 8, 10, 14]; // 1d 38%, 1.5d 12%, 2d 22%, 3d 15%, 4-7d 13%
    const purposes = ['Du lịch Đà Lạt', 'Cắm trại cuối tuần', 'Quay sự kiện', 'Du lịch biển', 'Vlog / Review'];
    const utmSessionIdsByChannel = [];

    console.log('[db:seed] Inserting 13,200 UTM sessions and event logs...');
    // Create 13,200 UTM sessions spread over 6 months
    const sessionDates = [];
    for (let i = 0; i < 13200; i++) {
      const ch = weightedPick(CHANNEL_WEIGHTS);
      const dayOffset = randInt(0, 182);
      const dStr = addDaysIso('2026-06-01', dayOffset);
      const rDev = rng();
      const device = rDev < 0.64 ? 'mobile' : rDev < 0.95 ? 'desktop' : 'tablet';
      const dist = weightedPick(HCMC_DISTRICTS).name;
      sessionDates.push({ ch, dStr, device, dist, idx: i });
    }

    // Batch insert utm_session in chunks of 1000
    const conversionSessions = [];
    for (let start = 0; start < sessionDates.length; start += 1000) {
      const chunk = sessionDates.slice(start, start + 1000);
      const vals = [];
      const params = [];
      let p = 1;
      for (const item of chunk) {
        const vid = `v_${Math.floor(item.idx / 1.8)}`;
        const sid = `s_${item.idx}_${sha256(String(item.idx)).slice(0, 8)}`;
        const landing = item.ch.source === 'facebook' ? '/thue-may-anh-da-lat' : item.ch.source === 'google' ? '/thue-lieu-cam-trai-da-lat' : '/';
        vals.push(`($${p++}, $${p++}, $${p++}, $${p++}, $${p++}, $${p++}, $${p++}, $${p++}, $${p++}, $${p++})`);
        params.push(vid, sid, item.ch.source, item.ch.medium, item.ch.campaign, landing, item.device, sha256(`ip-${item.idx % 4500}`), item.dist, `${item.dStr}T${String(randInt(7, 22)).padStart(2, '0')}:15:00+07:00`);
      }
      const res = await client.query(
        `INSERT INTO utm_session(visitor_id, session_token, utm_source, utm_medium, utm_campaign, landing_url, device_type, ip_hash, district, first_seen)
         VALUES ${vals.join(',')} RETURNING id, utm_source, utm_medium, first_seen`,
        params,
      );
      for (let k = 0; k < res.rows.length; k++) {
        const sRow = res.rows[k];
        utmSessionIdsByChannel.push(sRow.id);
        if (k < 60) {
          conversionSessions.push(sRow);
        }
      }
    }

    // Batch insert ~37,700 behavioral events (page_view, search, product_view, add_to_cart, begin_checkout)
    const eventRows = [];
    for (let i = 0; i < utmSessionIdsByChannel.length; i++) {
      const sessId = utmSessionIdsByChannel[i];
      const meta = sessionDates[i];
      const tsBase = `${meta.dStr}T${String(randInt(7, 22)).padStart(2, '0')}:20:00+07:00`;
      const m = models[Math.min(models.length - 1, Math.floor((rng() ** 2.2) * models.length))];
      eventRows.push([sessId, 'page_view', tsBase, null, meta.ch.source === 'facebook' ? '/thue-may-anh-da-lat' : '/']);
      if (rng() < 0.72) {
        eventRows.push([sessId, 'product_view', tsBase, m.id, `/thue-${slugify(m.name)}`]);
      }
      if (rng() < 0.48) {
        eventRows.push([sessId, 'search', tsBase, null, '/tim-kiem']);
      }
      if (rng() < 0.34) {
        eventRows.push([sessId, 'add_to_cart', tsBase, m.id, `/thue-${slugify(m.name)}`]);
      }
      if (rng() < 0.14) {
        eventRows.push([sessId, 'begin_checkout', tsBase, m.id, '/checkout']);
      }
    }
    for (let start = 0; start < eventRows.length; start += 1500) {
      const chunk = eventRows.slice(start, start + 1500);
      const vals = [];
      const params = [];
      let p = 1;
      for (const [sid, ev, ts, mid, url] of chunk) {
        vals.push(`($${p++}, $${p++}, $${p++}, $${p++}, $${p++})`);
        params.push(sid, ev, ts, mid, url);
      }
      await client.query(
        `INSERT INTO event_log(session_id, event_name, ts, model_id, page_url) VALUES ${vals.join(',')}`,
        params,
      );
    }

    console.log('[db:seed] Creating 480 rental orders across 6 months...');
    let orderSeq = 1;
    let payCodeSeq = 2026060001;

    for (let idx = 0; idx < 480; idx++) {
      const rawStatus = statusPlan[idx];
      const startDate = orderDates[idx];
      const startShift = rng() < 0.58 ? 'MORNING' : 'AFTERNOON';
      const slotCount = pick(durationChoices);
      const isDelivery = rng() < 0.28;
      const distInfo = weightedPick(HCMC_DISTRICTS);
      const distKm = isDelivery ? Number((1.5 + rng() * 7.8).toFixed(1)) : 0;
      const custId = idx < 180 ? customerIds[idx] : customerIds[randInt(returningCut, 179)];
      const sessionId = conversionSessions[idx % conversionSessions.length]?.id || utmSessionIdsByChannel[idx];
      const useVoucher = rng() < 0.20 ? pick(voucherIds) : null;
      const depositRatio = pick([0.3, 0.5, 0.5, 1.0]);

      // Pick 1..3 distinct models using Zipf-like skew, ensuring available units exist
      const lineTarget = rng() < 0.2 ? 1 : rng() < 0.6 ? 2 : 3;
      const chosenItems = [];
      let attempts = 0;
      while (chosenItems.length < lineTarget && attempts < 25) {
        attempts++;
        const mIdx = Math.min(models.length - 1, Math.floor((rng() ** 1.8) * models.length));
        const m = models[mIdx];
        if (slotCount < m.minSlots || chosenItems.some((x) => x.model.id === m.id)) continue;
        const win = getRentalWindow(startDate, startShift, slotCount, m.bufferSlots + (isDelivery ? 1 : 0));
        const freeUnit = m.units.find((uid) => canOccupy(uid, win.startSlot, win.bufferEndSlotExclusive));
        if (freeUnit) {
          chosenItems.push({ model: m, unitId: freeUnit, win });
        }
      }
      if (!chosenItems.length) {
        // Fallback: find any model with a free unit on +1..+5 days
        for (const m of models) {
          if (slotCount < m.minSlots) continue;
          const win = getRentalWindow(addDaysIso(startDate, 2), startShift, slotCount, m.bufferSlots);
          const freeUnit = m.units.find((uid) => canOccupy(uid, win.startSlot, win.bufferEndSlotExclusive));
          if (freeUnit) {
            chosenItems.push({ model: m, unitId: freeUnit, win });
            break;
          }
        }
      }

      const quote = calculateRentalQuote({
        items: chosenItems.map((ci) => ({
          modelId: String(ci.model.id),
          name: ci.model.name,
          qty: 1,
          minShifts: ci.model.minSlots,
          priceDay: ci.model.dayPrice,
          priceHalfDay: ci.model.halfPrice,
          priceWeek: ci.model.weekPrice,
          depositAmount: ci.model.depositAmount,
        })),
        startDate,
        startShift,
        slotCount,
        depositOnlineRatio: depositRatio,
        fulfillmentPickup: isDelivery ? 'HOME_DELIVERY' : 'STORE_PICKUP',
        fulfillmentReturn: isDelivery ? 'HOME_DELIVERY' : 'STORE_PICKUP',
        distanceKm: distKm,
        voucher: useVoucher
          ? {
              code: useVoucher.code,
              discountType: useVoucher.discount_type,
              value: Number(useVoucher.value),
              maxDiscountAmount: useVoucher.max_discount_amount ? Number(useVoucher.max_discount_amount) : undefined,
              minOrderAmount: Number(useVoucher.min_order_amount),
            }
          : null,
      });

      const win0 = getRentalWindow(startDate, startShift, slotCount, 0);
      const finalStatus =
        rawStatus === 'COMPLETED_CLEAN' || rawStatus === 'COMPLETED_DAMAGED' ? 'COMPLETED' : rawStatus;
      const publicCode = `TC-${startDate.replace(/-/g, '').slice(2)}-${String(orderSeq++).padStart(4, '0')}-${sha256(String(idx)).slice(0, 4).toUpperCase()}`;
      const lateFee = rawStatus === 'OVERDUE' ? Math.round(chosenItems[0].model.halfPrice * 1.5) : 0;
      const compAmt = rawStatus === 'COMPLETED_DAMAGED' ? randInt(250000, 1200000) : 0;

      const ordRes = await client.query(
        `INSERT INTO rental_order(
           public_order_code, customer_id, branch_id, start_date, start_shift, slot_count,
           start_slot, end_slot, pickup_at, return_at, actual_return_at,
           fulfillment_pickup, fulfillment_return, delivery_address, district, lat, lng, distance_km,
           rental_purpose, status, total_rent, surcharge_total, voucher_id, voucher_discount,
           delivery_fee, total_amount, deposit_total, online_deposit_ratio, online_deposit,
           pay_on_receive_deposit, late_fee, compensation_amount, utm_session_id,
           idempotency_key, created_at
         ) VALUES (
           $1, $2, 1, $3, $4, $5, $6, $7, $8, $9, $10,
           $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23,
           $24, $25, $26, $27, $28, $29, $30, $31, $32, $33, $34
         ) RETURNING id`,
        [
          publicCode,
          custId,
          startDate,
          startShift,
          slotCount,
          win0.startSlot,
          win0.endSlotExclusive,
          win0.pickupAtIso,
          win0.returnAtIso,
          finalStatus === 'COMPLETED' ? win0.returnAtIso : null,
          isDelivery ? 'HOME_DELIVERY' : 'STORE_PICKUP',
          isDelivery ? 'HOME_DELIVERY' : 'STORE_PICKUP',
          isDelivery ? `${randInt(10, 420)} Đường số ${randInt(1, 20)}, ${distInfo.name}, TP.HCM` : null,
          distInfo.name,
          distInfo.lat + (rng() - 0.5) * 0.015,
          distInfo.lng + (rng() - 0.5) * 0.015,
          distKm,
          pick(purposes),
          finalStatus,
          quote.netRent,
          quote.surchargeTotal,
          useVoucher ? useVoucher.id : null,
          quote.voucherDiscount,
          quote.deliveryFee,
          quote.netRent + quote.deliveryFee,
          quote.totalDeposit,
          depositRatio,
          quote.onlineDeposit,
          quote.payOnReceiveDeposit,
          lateFee,
          compAmt,
          sessionId,
          `seed-order-${idx}`,
          `${startDate}T09:${String(randInt(10, 55)).padStart(2, '0')}:00+07:00`,
        ],
      );
      const orderId = ordRes.rows[0].id;

      for (let li = 0; li < chosenItems.length; li++) {
        const ci = chosenItems[li];
        const qb = quote.items[li];
        const oiRes = await client.query(
          `INSERT INTO order_item(
             order_id, model_id, unit_id, price_day_snapshot, price_half_snapshot,
             price_snapshot, slot_count, deposit_amount
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
          [orderId, ci.model.id, ci.unitId, ci.model.dayPrice, ci.model.halfPrice, qb.lineRent, slotCount, qb.lineDeposit],
        );

        // Only reserve active future/current allocations so historical completed orders don't block demo dates
        if (['CONFIRMED', 'IN_RENTAL', 'OVERDUE'].includes(finalStatus)) {
          markOccupy(ci.unitId, ci.win.startSlot, ci.win.bufferEndSlotExclusive);
          await client.query(
            `INSERT INTO allocation(unit_id, order_item_id, period, kind) VALUES ($1, $2, int4range($3, $4, '[)'), 'RENT')`,
            [ci.unitId, oiRes.rows[0].id, ci.win.startSlot, ci.win.bufferEndSlotExclusive],
          );
        }

        if (rawStatus === 'COMPLETED_DAMAGED' && li === 0) {
          await client.query(
            `INSERT INTO damage_report(order_item_id, description, severity, actual_repair_cost, proposed_amount, approved_amount, approved_by, approval_status, reason)
             VALUES ($1, 'Trầy xước vỏ và gãy ngàm phụ kiện khi trả', 2, $2, $2, $2, $3, 'APPROVED', 'Duyệt trừ cọc theo bảng giá sửa chữa')`,
            [oiRes.rows[0].id, compAmt, staffIds.OWNER],
          );
          await client.query(
            `INSERT INTO maintenance_log(unit_id, maint_type, start_date, end_date, cost, notes)
             VALUES ($1, 'REPAIR', $2, $2, $3, 'Sửa chữa sau đơn hư hỏng')`,
            [ci.unitId, win0.returnDate, Math.round(compAmt * 0.85)],
          );
        }
      }

      if (useVoucher && finalStatus !== 'EXPIRED') {
        await client.query(
          `INSERT INTO voucher_redemption(voucher_id, order_id, customer_id, discount_amount) VALUES ($1, $2, $3, $4)`,
          [useVoucher.id, orderId, custId, quote.voucherDiscount],
        );
      }

      if (isDelivery) {
        await client.query(
          `INSERT INTO delivery_order(order_id, direction, address, district, lat, lng, distance_km, fee, scheduled_window, shipper_id, status)
           VALUES ($1, 'DELIVERY', $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
          [
            orderId,
            `${distInfo.name}, TP.HCM`,
            distInfo.name,
            distInfo.lat,
            distInfo.lng,
            distKm,
            quote.deliveryFee,
            `${startDate} ${startShift}`,
            staffIds.SHIPPER,
            finalStatus === 'CONFIRMED' ? 'ASSIGNED' : 'COMPLETED',
          ],
        );
      }

      // Payments & deposit ledger
      const payStatus = finalStatus === 'EXPIRED' ? 'EXPIRED' : 'PAID';
      const pRes = await client.query(
        `INSERT INTO payment(order_id, order_code, kind, amount, channel, bank_ref, status, idempotency_key, paid_at, created_at)
         VALUES ($1, $2, 'ONLINE_CHECKOUT', $3, 'PAYOS', $4, $5, $6, $7, $7) RETURNING id`,
        [orderId, payCodeSeq++, quote.payNowTotal, `PAYOS-${orderId}`, payStatus, `pay-${orderId}`, `${startDate}T09:20:00+07:00`],
      );
      await client.query(
        `INSERT INTO payment_event(payment_id, order_code, source, payload_json, signature_valid, process_result, ts)
         VALUES ($1, $2, 'WEBHOOK', '{"status":"PAID"}', true, $3, $4)`,
        [pRes.rows[0].id, payCodeSeq - 1, payStatus === 'PAID' ? 'OK' : 'EXPIRED', `${startDate}T09:21:00+07:00`],
      );

      if (payStatus === 'PAID') {
        await client.query(
          `INSERT INTO deposit_ledger(order_id, entry_type, amount, reason) VALUES ($1, 'ONLINE_RECEIPT', $2, 'Thu online qua PayOS')`,
          [orderId, quote.onlineDeposit],
        );
        await client.query(
          `INSERT INTO event_log(session_id, event_name, ts, order_id, page_url) VALUES ($1, 'purchase', $2, $3, '/checkout/result')`,
          [sessionId, `${startDate}T09:22:00+07:00`, orderId],
        );
      }

      if (['COMPLETED', 'IN_RENTAL', 'OVERDUE'].includes(finalStatus)) {
        await client.query(
          `INSERT INTO deposit_ledger(order_id, entry_type, amount, reason) VALUES ($1, 'ON_SITE_RECEIPT', $2, 'Thu phần cọc còn lại khi bàn giao')`,
          [orderId, quote.payOnReceiveDeposit],
        );
      }
      if (finalStatus === 'COMPLETED') {
        const refundAmt = Math.max(0, quote.totalDeposit - compAmt - lateFee);
        await client.query(
          `INSERT INTO deposit_ledger(order_id, entry_type, amount, reason, actor_id) VALUES ($1, 'REFUND', $2, 'Hoàn cọc sau kiểm tra', $3)`,
          [orderId, refundAmt, staffIds.OWNER],
        );
        if (idx % 2 === 0) {
          await client.query(
            `INSERT INTO review(order_id, model_id, customer_id, rating, content, location_tag, status)
             VALUES ($1, $2, $3, $4, $5, $6, 'APPROVED')`,
            [
              orderId,
              chosenItems[0].model.id,
              custId,
              rng() < 0.8 ? 5 : 4,
              'Thiết bị sạch đẹp, pin đầy đủ, giao nhận đúng giờ. Rất hài lòng cho chuyến đi!',
              pick(['Đà Lạt', 'Phú Quốc', 'Hồ Trị An', 'TP.HCM']),
            ],
          );
        }
      }
    }

    // 5. Security Anomaly Scenarios (Mục 3.7.3)
    console.log('[db:seed] Inserting Mục 3.7.3 security anomaly scenarios...');
    // 5a. 3 brute-force login waves (>=10 failed attempts/IP in 15 min, 1 targeting admin)
    const attackerIps = ['113.161.42.99', '171.244.19.88', '14.162.88.12'];
    for (let w = 0; w < 3; w++) {
      const targetEmail = w === 0 ? 'admin@techcamp.vn' : `khach${w + 5}@example.com`;
      for (let a = 0; a < 12; a++) {
        await client.query(
          `INSERT INTO login_attempt(email, ip_hash, success, reason, ts)
           VALUES ($1, $2, false, 'INVALID_PASSWORD', now() - interval '2 hours' + ($3 || ' minutes')::interval)`,
          [targetEmail, sha256(attackerIps[w]), String(a)],
        );
      }
    }
    // 5b. 4 invalid webhook signatures & failed payment spike
    for (let s = 0; s < 4; s++) {
      await client.query(
        `INSERT INTO payment_event(order_code, source, payload_json, signature_valid, process_result, ts)
         VALUES ($1, 'WEBHOOK', '{"tampered":true}', false, 'INVALID_SIGNATURE', now() - interval '1 day')`,
        [999000 + s],
      );
    }
    // 5c. ~600 invalid referral clicks from 2 IPs in 1 hour
    const botLink = referralLinks[0];
    const botIpHashes = [sha256('185.220.101.5'), sha256('45.155.205.77')];
    for (let start = 0; start < 600; start += 200) {
      const vals = [];
      const params = [];
      let p = 1;
      for (let k = 0; k < 200; k++) {
        vals.push(`($${p++}, $${p++}, $${p++}, false, now() - interval '3 hours')`);
        params.push(botLink.id, botIpHashes[(start + k) % 2], sha256('BotUA/1.0'));
      }
      await client.query(
        `INSERT INTO referral_click(link_id, ip_hash, user_agent_hash, is_valid, clicked_at) VALUES ${vals.join(',')}`,
        params,
      );
    }
    // 5d. Alerts matching operational monitoring
    await client.query(`
      INSERT INTO alert(alert_type, target_entity, target_id, severity, message, status) VALUES
        ('BRUTE_FORCE_LOGIN', 'USER', 'admin@techcamp.vn', 'HIGH', 'Phát hiện 12 lần đăng nhập sai liên tiếp từ cùng IP nhắm vào tài khoản quản trị', 'OPEN'),
        ('INVALID_SIGNATURE', 'PAYMENT', '999000', 'CRITICAL', '4 webhook giả mạo chữ ký HMAC bị từ chối trong 24 giờ qua', 'OPEN'),
        ('OVERDUE_RENTAL', 'ORDER', 'OVERDUE', 'MEDIUM', 'Có 6 đơn thuê đang quá hạn trả sau ân hạn 60 phút', 'OPEN'),
        ('CLICK_FRAUD', 'REFERRAL', $1, 'MEDIUM', 'Phát hiện ~600 click ảo từ 2 IP vào mã giới thiệu trong 1 giờ', 'OPEN');
    `, [botLink.code]);

    // 6. Populate daily_* ETL tables from inserted operational & tracking data
    console.log('[db:seed] Aggregating daily_revenue, daily_unit_usage, daily_channel_funnel, daily_security...');
    await client.query(`
      INSERT INTO daily_revenue(day, branch_id, orders_count, confirmed_orders, cancelled_orders, total_rent, delivery_fee, late_fee, compensation_amount)
      SELECT
        start_date,
        branch_id,
        COUNT(*)::int,
        COUNT(*) FILTER (WHERE status IN ('CONFIRMED','OUT_FOR_DELIVERY','IN_RENTAL','OVERDUE','RETURNED','DAMAGE_REVIEW','COMPLETED','DISPUTE'))::int,
        COUNT(*) FILTER (WHERE status IN ('CANCELLED','LATE_CANCEL','NO_SHOW'))::int,
        COALESCE(SUM(total_rent) FILTER (WHERE status NOT IN ('EXPIRED','PENDING_PAYMENT')), 0),
        COALESCE(SUM(delivery_fee) FILTER (WHERE status NOT IN ('EXPIRED','PENDING_PAYMENT')), 0),
        COALESCE(SUM(late_fee), 0),
        COALESCE(SUM(compensation_amount), 0)
      FROM rental_order
      GROUP BY start_date, branch_id
      ON CONFLICT (day, branch_id) DO UPDATE SET
        orders_count = EXCLUDED.orders_count,
        confirmed_orders = EXCLUDED.confirmed_orders,
        cancelled_orders = EXCLUDED.cancelled_orders,
        total_rent = EXCLUDED.total_rent,
        delivery_fee = EXCLUDED.delivery_fee,
        late_fee = EXCLUDED.late_fee,
        compensation_amount = EXCLUDED.compensation_amount;
    `);

    await client.query(`
      INSERT INTO daily_unit_usage(day, model_id, branch_id, rented_slots, available_slots, rent_revenue)
      SELECT
        ro.start_date,
        oi.model_id,
        ro.branch_id,
        SUM(oi.slot_count)::int AS rented_slots,
        GREATEST(2, (SELECT COUNT(*)::int * 2 FROM asset_unit au WHERE au.model_id = oi.model_id AND au.branch_id = ro.branch_id)) AS available_slots,
        SUM(oi.price_snapshot) AS rent_revenue
      FROM order_item oi
      JOIN rental_order ro ON ro.id = oi.order_id
      WHERE ro.status NOT IN ('EXPIRED', 'CANCELLED', 'LATE_CANCEL', 'NO_SHOW')
      GROUP BY ro.start_date, oi.model_id, ro.branch_id
      ON CONFLICT (day, model_id, branch_id) DO UPDATE SET
        rented_slots = EXCLUDED.rented_slots,
        available_slots = EXCLUDED.available_slots,
        rent_revenue = EXCLUDED.rent_revenue;
    `);

    await client.query(`
      INSERT INTO daily_channel_funnel(day, utm_source, utm_medium, sessions_count, product_views, add_to_carts, begin_checkouts, purchases, revenue)
      SELECT
        DATE(s.first_seen) AS day,
        COALESCE(s.utm_source, 'direct'),
        COALESCE(s.utm_medium, 'none'),
        COUNT(DISTINCT s.id)::int,
        COUNT(el.id) FILTER (WHERE el.event_name = 'product_view')::int,
        COUNT(el.id) FILTER (WHERE el.event_name = 'add_to_cart')::int,
        COUNT(el.id) FILTER (WHERE el.event_name = 'begin_checkout')::int,
        COUNT(el.id) FILTER (WHERE el.event_name = 'purchase')::int,
        COALESCE((
          SELECT SUM(ro.total_rent)
          FROM rental_order ro
          JOIN utm_session s2 ON s2.id = ro.utm_session_id
          WHERE DATE(s2.first_seen) = DATE(s.first_seen)
            AND COALESCE(s2.utm_source, 'direct') = COALESCE(s.utm_source, 'direct')
            AND COALESCE(s2.utm_medium, 'none') = COALESCE(s.utm_medium, 'none')
            AND ro.status NOT IN ('EXPIRED','PENDING_PAYMENT')
        ), 0)
      FROM utm_session s
      LEFT JOIN event_log el ON el.session_id = s.id
      GROUP BY DATE(s.first_seen), COALESCE(s.utm_source, 'direct'), COALESCE(s.utm_medium, 'none')
      ON CONFLICT DO NOTHING;
    `);

    await client.query(`
      INSERT INTO daily_security(day, payment_total, payment_failed, invalid_signatures, failed_logins, cancelled_orders, referral_clicks_total, referral_clicks_invalid)
      SELECT
        d.day,
        COALESCE(pe.total_pay, 0),
        COALESCE(pe.failed_pay, 0),
        COALESCE(pe.bad_sig, 0),
        COALESCE(la.failed, 0),
        COALESCE(ro.cancelled, 0),
        COALESCE(rc.total_clicks, 0),
        COALESCE(rc.bad_clicks, 0)
      FROM (
        SELECT generate_series('2026-06-01'::date, CURRENT_DATE, '1 day'::interval)::date AS day
      ) d
      LEFT JOIN (
        SELECT DATE(ts) AS day, COUNT(*)::int AS total_pay,
               COUNT(*) FILTER (WHERE process_result <> 'OK')::int AS failed_pay,
               COUNT(*) FILTER (WHERE NOT signature_valid)::int AS bad_sig
        FROM payment_event GROUP BY 1
      ) pe ON pe.day = d.day
      LEFT JOIN (
        SELECT DATE(ts) AS day, COUNT(*) FILTER (WHERE NOT success)::int AS failed
        FROM login_attempt GROUP BY 1
      ) la ON la.day = d.day
      LEFT JOIN (
        SELECT start_date AS day, COUNT(*) FILTER (WHERE status IN ('CANCELLED','LATE_CANCEL','NO_SHOW'))::int AS cancelled
        FROM rental_order GROUP BY 1
      ) ro ON ro.day = d.day
      LEFT JOIN (
        SELECT DATE(clicked_at) AS day, COUNT(*)::int AS total_clicks,
               COUNT(*) FILTER (WHERE NOT is_valid)::int AS bad_clicks
        FROM referral_click GROUP BY 1
      ) rc ON rc.day = d.day
      ON CONFLICT (day) DO UPDATE SET
        payment_total = EXCLUDED.payment_total,
        payment_failed = EXCLUDED.payment_failed,
        invalid_signatures = EXCLUDED.invalid_signatures,
        failed_logins = EXCLUDED.failed_logins,
        cancelled_orders = EXCLUDED.cancelled_orders,
        referral_clicks_total = EXCLUDED.referral_clicks_total,
        referral_clicks_invalid = EXCLUDED.referral_clicks_invalid;
    `);

    await client.query('COMMIT');
    console.log('[db:seed] Seed completed: 8 categories, 72 models, 260 units, 180 customers, 480 orders, 13,200 sessions.');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((err) => {
  console.error('[db:seed] Error:', err);
  process.exit(1);
});
