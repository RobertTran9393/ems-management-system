/**
 * EMS (Education Management System) - Full-Module Automated E2E Test Suite
 * Tests all 11 backend modules + cross-module business flows + accounting math + security/RBAC
 * Run: node scripts/test-all-modules.mjs [API_BASE_URL]
 */

const BASE_URL = process.argv[2] || 'http://localhost:8000';
const now = new Date();
const CUR_MONTH = now.getMonth() + 1;
const CUR_YEAR = now.getFullYear();

const results = [];
let currentSuite = '';

function suite(name) {
  currentSuite = name;
  console.log(`\n============================================================`);
  console.log(`🧪 ${name}`);
  console.log(`============================================================`);
}

function record(status, name, detail = '') {
  const icon = status === 'PASS' ? '✅' : status === 'WARN' ? '⚠️' : '❌';
  console.log(`  ${icon} [${status}] ${name}${detail ? ` — ${detail}` : ''}`);
  results.push({ suite: currentSuite, status, name, detail });
}

async function req(method, path, { token, body, formData } = {}) {
  const headers = {};
  if (token) headers['Authorization'] = `Bearer ${token}`;
  let fetchBody;
  if (formData) {
    fetchBody = formData;
  } else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    fetchBody = JSON.stringify(body);
  }
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers,
    body: fetchBody,
  });
  let json = null;
  const text = await res.text();
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text };
  }
  return { status: res.status, ok: res.ok, json };
}

async function run() {
  console.log(`🚀 Starting EMS Full-Module Test Suite against: ${BASE_URL}`);
  console.log(`📅 Period under test: Month ${CUR_MONTH}/${CUR_YEAR}`);

  const ctx = {};

  // =========================================================================
  // SUITE 0: HEALTH & SECURITY / RBAC AUDIT
  // =========================================================================
  suite('0. HEALTH CHECK & SECURITY / RBAC');

  {
    const r = await req('GET', '/health');
    if (r.status === 200 && r.json?.status === 'UP') {
      record('PASS', 'GET /health', `version=${r.json.version}`);
    } else {
      record('FAIL', 'GET /health', `status=${r.status}`);
      process.exit(1);
    }
  }

  {
    const r = await req('GET', '/api/core/users', { token: 'invalid.jwt.token' });
    if (r.status === 401) {
      record('PASS', 'Invalid JWT token rejected (401)');
    } else {
      record('FAIL', 'Invalid JWT token rejected', `Expected 401, got ${r.status}`);
    }
  }

  {
    const rUsers = await req('GET', '/api/core/users');
    const rPayroll = await req('GET', `/api/payroll?month=${CUR_MONTH}&year=${CUR_YEAR}`);
    const rFund = await req('GET', '/api/fund/summary');
    if (rUsers.status === 401 && rPayroll.status === 401 && rFund.status === 401) {
      record('PASS', 'Protected endpoints require authentication (401 without token)');
    } else {
      record(
        'FAIL',
        'SECURITY: Unauthenticated access to sensitive APIs',
        `users=${rUsers.status}, payroll=${rPayroll.status}, fund=${rFund.status} (requireAuth chưa được gắn vào router!)`
      );
    }
  }

  {
    const r = await req('POST', '/api/core/auth/login', {
      body: { email: 'admin@sbr.edu.vn', password: 'wrongpassword' },
    });
    if (r.status === 401 && !r.json.success) {
      record('PASS', 'Login rejects wrong password (401)');
    } else {
      record('FAIL', 'Login wrong password check', `got ${r.status}`);
    }
  }

  // =========================================================================
  // SUITE 1: MOD-CORE (Auth, Branches, Users, Configs, Branding, Permissions)
  // =========================================================================
  suite('1. MOD-CORE (Auth, Users, Branches, Configs, Branding, Permissions)');

  const loginAccounts = [
    ['admin', 'admin@sbr.edu.vn'],
    ['accountant', 'ketoan@sbr.edu.vn'],
    ['academic', 'giaovu@sbr.edu.vn'],
    ['teacher', 'gv.ngoc@sbr.edu.vn'],
    ['teacherPT', 'gv.dung@sbr.edu.vn'],
    ['sale', 'sale@sbr.edu.vn'],
  ];

  ctx.tokens = {};
  ctx.users = {};
  for (const [key, email] of loginAccounts) {
    const r = await req('POST', '/api/core/auth/login', {
      body: { email, password: '123456' },
    });
    if (r.status === 200 && r.json.success && r.json.token) {
      ctx.tokens[key] = r.json.token;
      ctx.users[key] = r.json.user;
      record('PASS', `Login ${key.toUpperCase()} (${email})`, `role=${r.json.user.role}`);
    } else {
      record('FAIL', `Login ${key.toUpperCase()} (${email})`, `status=${r.status} msg=${r.json?.message}`);
    }
  }

  // RBAC check: TEACHER accessing Admin endpoints (e.g. PUT /api/core/branding or POST /api/core/users)
  {
    const r = await req('PUT', '/api/core/configs/TEST_RBAC_KEY', {
      token: ctx.tokens.teacher,
      body: { value: 'hacked', description: 'RBAC test', category: 'GENERAL' },
    });
    if (r.status === 403) {
      record('PASS', 'RBAC: TEACHER blocked from modifying SystemConfig (403)');
    } else {
      record(
        'FAIL',
        'SECURITY RBAC: TEACHER allowed to modify SystemConfig!',
        `Expected 403, got ${r.status} (requireRoles chưa được áp dụng!)`
      );
      await req('DELETE', '/api/core/configs/TEST_RBAC_KEY', { token: ctx.tokens.admin });
    }
  }

  // Branches
  {
    const r = await req('GET', '/api/core/branches', { token: ctx.tokens.admin });
    if (r.ok && r.json.data?.length > 0) {
      ctx.branch = r.json.data[0];
      record('PASS', 'GET /api/core/branches', `count=${r.json.data.length}, default=${ctx.branch.code}`);
    } else {
      record('FAIL', 'GET /api/core/branches', JSON.stringify(r.json));
    }

    const rNew = await req('POST', '/api/core/branches', {
      token: ctx.tokens.admin,
      body: {
        code: `CN_TEST_${Date.now().toString().slice(-4)}`,
        name: 'Cơ sở Test Tự Động',
        address: '99 Đường Test, Hà Nội',
        gpsLatitude: 21.0285,
        gpsLongitude: 105.8542,
        gpsRadiusMeters: 150,
      },
    });
    if (rNew.ok && rNew.json.data?.id) {
      ctx.testBranch = rNew.json.data;
      record('PASS', 'POST /api/core/branches', `created=${ctx.testBranch.code}`);
    } else {
      record('FAIL', 'POST /api/core/branches', rNew.json?.message);
    }
  }

  // Users CRUD + Reset Password
  {
    const ts = Date.now().toString().slice(-6);
    const rCreate = await req('POST', '/api/core/users', {
      token: ctx.tokens.admin,
      body: {
        branchId: ctx.branch.id,
        role: 'SALE',
        fullName: 'Nhân Viên Test E2E',
        email: `test_e2e_${ts}@sbr.edu.vn`,
        phone: `0988${ts}`,
        contractType: 'FULLTIME',
        baseSalary: 12000000,
      },
    });
    if (rCreate.ok && rCreate.json.data?.id) {
      ctx.testUser = rCreate.json.data;
      record('PASS', 'POST /api/core/users', `id=${ctx.testUser.id.slice(0, 8)}`);

      const rUpd = await req('PUT', `/api/core/users/${ctx.testUser.id}`, {
        token: ctx.tokens.admin,
        body: { fullName: 'Nhân Viên Test E2E (Updated)', baseSalary: 13000000 },
      });
      record(rUpd.ok ? 'PASS' : 'FAIL', 'PUT /api/core/users/:id', rUpd.json?.message);

      const rReset = await req('POST', `/api/core/users/${ctx.testUser.id}/reset-password`, {
        token: ctx.tokens.admin,
        body: { newPassword: 'NewPass@2026' },
      });
      const rLoginNew = await req('POST', '/api/core/auth/login', {
        body: { email: ctx.testUser.email, password: 'NewPass@2026' },
      });
      record(
        rReset.ok && rLoginNew.ok ? 'PASS' : 'FAIL',
        'POST /api/core/users/:id/reset-password + re-login',
        rLoginNew.ok ? 'Login with new password OK' : rLoginNew.json?.message
      );
    } else {
      record('FAIL', 'POST /api/core/users', rCreate.json?.message);
    }
  }

  // Permissions & Branding consistency check
  {
    const rPerm = await req('GET', '/api/core/permissions', { token: ctx.tokens.admin });
    const hasCashbookInDefault = Boolean(rPerm.json?.data?.defaultModules?.CASHBOOK);
    const adminHasCashbook = rPerm.json?.data?.rolePermissions?.ADMIN?.includes('CASHBOOK');
    if (hasCashbookInDefault && adminHasCashbook) {
      record('PASS', 'GET /api/core/permissions includes CASHBOOK module');
    } else {
      record(
        'FAIL',
        'BUG: Backend /api/core/permissions missing CASHBOOK module',
        `defaultModules.CASHBOOK=${hasCashbookInDefault}, ADMIN.includes(CASHBOOK)=${adminHasCashbook}`
      );
    }

    const rBrand = await req('GET', '/api/core/branding', { token: ctx.tokens.admin });
    record(rBrand.ok && rBrand.json.data?.systemName ? 'PASS' : 'FAIL', 'GET /api/core/branding', rBrand.json?.data?.systemName);

    const rStats = await req('GET', '/api/core/stats', { token: ctx.tokens.admin });
    record(rStats.ok && rStats.json.data ? 'PASS' : 'FAIL', 'GET /api/core/stats', JSON.stringify(rStats.json?.data));
  }

  // =========================================================================
  // SUITE 2: MOD-CATALOG (Courses, Combos, Classes)
  // =========================================================================
  suite('2. MOD-CATALOG (Courses, Combos, Classes & Auto-24 Sessions)');

  {
    const rCourses = await req('GET', '/api/catalog/courses', { token: ctx.tokens.admin });
    const rCombos = await req('GET', '/api/catalog/combos', { token: ctx.tokens.admin });
    const rClasses = await req('GET', '/api/catalog/classes', { token: ctx.tokens.admin });

    ctx.course = rCourses.json?.data?.[0];
    ctx.combo = rCombos.json?.data?.[0];
    ctx.existingClass = rClasses.json?.data?.[0];

    record(rCourses.ok && ctx.course ? 'PASS' : 'FAIL', 'GET /api/catalog/courses', `count=${rCourses.json?.data?.length}`);
    record(rCombos.ok && ctx.combo ? 'PASS' : 'FAIL', 'GET /api/catalog/combos', `count=${rCombos.json?.data?.length}`);
    record(rClasses.ok && ctx.existingClass ? 'PASS' : 'FAIL', 'GET /api/catalog/classes', `count=${rClasses.json?.data?.length}`);

    // Create custom course with 16 sessions (to test whether POS uses course.totalSessions!)
    const ts = Date.now().toString().slice(-4);
    const rNewCourse = await req('POST', '/api/catalog/courses', {
      token: ctx.tokens.admin,
      body: {
        courseCode: `KNS_TEST_${ts}`,
        name: 'Kỹ Năng Sống Test 16 Buổi',
        subjectType: 'KY_NANG_SONG',
        levelOrder: 9,
        totalSessions: 16,
        standardMonths: 2,
        maxMonths: 3,
        tuitionFee: 2400000,
      },
    });
    if (rNewCourse.ok && rNewCourse.json.data?.id) {
      ctx.testCourse = rNewCourse.json.data;
      record('PASS', 'POST /api/catalog/courses (16 sessions)', `id=${ctx.testCourse.id.slice(0, 8)}`);

      const rUpd = await req('PUT', `/api/catalog/courses/${ctx.testCourse.id}`, {
        token: ctx.tokens.admin,
        body: { tuitionFee: 2500000 },
      });
      if (rUpd.ok && rUpd.json?.data) ctx.testCourse = rUpd.json.data;
      record(rUpd.ok ? 'PASS' : 'FAIL', 'PUT /api/catalog/courses/:id', `tuitionFee=${rUpd.json?.data?.tuitionFee}`);
    } else {
      record('FAIL', 'POST /api/catalog/courses', rNewCourse.json?.message);
    }

    // Create class & auto-generate sessions
    const rNewClass = await req('POST', '/api/catalog/classes', {
      token: ctx.tokens.admin,
      body: {
        classCode: `LOP_TEST_${ts}`,
        courseId: ctx.testCourse ? ctx.testCourse.id : ctx.course.id,
        branchId: ctx.branch.id,
        roomName: 'Phòng 202',
        mainTeacherId: ctx.users.teacher.id,
        scheduleDays: '3,5,7',
        scheduleTime: '18:00 - 19:30',
        startDate: new Date().toISOString(),
        maxStudents: 12,
      },
    });
    if (rNewClass.ok && rNewClass.json.sessionsCount === 24) {
      ctx.testClass = rNewClass.json.data;
      record(
        'WARN',
        'POST /api/catalog/classes created 24 sessions even for 16-session course',
        `class=${ctx.testClass.classCode}, sessionsCount=${rNewClass.json.sessionsCount} (hardcoded 24 instead of course.totalSessions)`
      );
    } else if (rNewClass.ok) {
      ctx.testClass = rNewClass.json.data;
      record('PASS', 'POST /api/catalog/classes', `sessions=${rNewClass.json.sessionsCount}`);
    } else {
      record('FAIL', 'POST /api/catalog/classes', rNewClass.json?.message);
    }
  }

  // =========================================================================
  // SUITE 3: MOD-INVENTORY (Products, Opening Stock, Adjustment, Logs)
  // =========================================================================
  suite('3. MOD-INVENTORY (Products, Opening Stock, Adjust, Logs)');

  {
    const ts = Date.now().toString().slice(-4);
    const rProd = await req('POST', '/api/inventory/products', {
      token: ctx.tokens.admin,
      body: {
        sku: `SP-TEST-${ts}`,
        name: 'Bộ Bàn Tính Test E2E',
        unit: 'Bộ',
        costPrice: 50000,
        sellingPrice: 150000,
        initialQty: 10,
        branchId: ctx.branch.id,
      },
    });
    if (rProd.ok && rProd.json.data?.id) {
      ctx.testProduct = rProd.json.data;
      record('PASS', 'POST /api/inventory/products', `sku=${ctx.testProduct.sku}`);

      // Opening stock = 25
      const rOpen = await req('POST', '/api/inventory/opening-stock', {
        token: ctx.tokens.admin,
        body: {
          branchId: ctx.branch.id,
          items: [{ productId: ctx.testProduct.id, quantity: 25 }],
          notes: 'Khai báo đầu kỳ Test E2E',
        },
      });
      record(rOpen.ok ? 'PASS' : 'FAIL', 'POST /api/inventory/opening-stock (set=25)', rOpen.json?.message);

      // Adjust +5 -> 30
      const rAdj = await req('POST', '/api/inventory/adjust', {
        token: ctx.tokens.admin,
        body: { branchId: ctx.branch.id, productId: ctx.testProduct.id, changeQty: 5, actionType: 'IMPORT' },
      });
      const stockAfter = rAdj.json?.data?.quantity;
      record(
        rAdj.ok && stockAfter === 30 ? 'PASS' : 'FAIL',
        'POST /api/inventory/adjust (+5 => 30)',
        `quantity=${stockAfter}`
      );

      // Negative stock guard test
      const rNeg = await req('POST', '/api/inventory/adjust', {
        token: ctx.tokens.admin,
        body: { branchId: ctx.branch.id, productId: ctx.testProduct.id, changeQty: -50, actionType: 'ADJUSTMENT' },
      });
      if (rNeg.ok && rNeg.json?.data?.quantity < 0) {
        record(
          'WARN',
          'BUG: Inventory allows negative stock!',
          `quantity became ${rNeg.json.data.quantity} (thiếu kiểm tra tồn kho >= 0)`
        );
        // Restore to 30
        await req('POST', '/api/inventory/opening-stock', {
          token: ctx.tokens.admin,
          body: { branchId: ctx.branch.id, items: [{ productId: ctx.testProduct.id, quantity: 30 }], notes: 'Restore' },
        });
      } else {
        record('PASS', 'Inventory blocks negative stock');
      }

      const rLogs = await req('GET', `/api/inventory/logs?productId=${ctx.testProduct.id}`, { token: ctx.tokens.admin });
      record(
        rLogs.ok && rLogs.json.data?.length >= 3 ? 'PASS' : 'FAIL',
        'GET /api/inventory/logs',
        `logs=${rLogs.json?.data?.length}`
      );
    } else {
      record('FAIL', 'POST /api/inventory/products', rProd.json?.message);
    }
  }

  // =========================================================================
  // SUITE 4: MOD-CRM (Lead -> Consulting -> Trial Session)
  // =========================================================================
  suite('4. MOD-CRM (Lead Lifecycle & Trial Session)');

  {
    const ts = Date.now().toString().slice(-5);
    const rLead = await req('POST', '/api/crm/leads', {
      token: ctx.tokens.sale,
      body: {
        branchId: ctx.branch.id,
        parentName: 'Chị Lan Test E2E',
        parentPhone: `09123${ts}`,
        studentName: 'Bé Minh An Test',
        studentDob: '2018-05-15',
        interestedSubject: 'Toán trí tuệ',
        leadSource: 'Facebook Ads',
        assignedUserId: ctx.users.sale.id,
        notes: 'Phụ huynh quan tâm lớp cuối tuần',
      },
    });
    if (rLead.ok && rLead.json.data?.id) {
      ctx.testLead = rLead.json.data;
      record('PASS', 'POST /api/crm/leads', `id=${ctx.testLead.id.slice(0, 8)}, status=${ctx.testLead.status}`);

      const rStatus = await req('PATCH', `/api/crm/leads/${ctx.testLead.id}/status`, {
        token: ctx.tokens.sale,
        body: { status: 'CONSULTING', notes: 'Đã gọi tư vấn lần 1' },
      });
      record(
        rStatus.ok && rStatus.json.data?.status === 'CONSULTING' ? 'PASS' : 'FAIL',
        'PATCH /api/crm/leads/:id/status (NEW -> CONSULTING)'
      );

      const rTrial = await req('POST', `/api/crm/leads/${ctx.testLead.id}/trial`, {
        token: ctx.tokens.sale,
        body: {
          teacherId: ctx.users.teacher.id,
          trialDate: new Date().toISOString(),
          attendanceStatus: 'PRESENT',
          entryTestScore: 8.5,
          teacherEvaluation: 'Bé tiếp thu nhanh, tập trung tốt',
        },
      });
      const rLeadsAfter = await req('GET', `/api/crm/leads?status=TRIAL_ATTENDED`, { token: ctx.tokens.sale });
      const foundAttended = rLeadsAfter.json?.data?.some((l) => l.id === ctx.testLead.id);
      record(
        rTrial.ok && foundAttended ? 'PASS' : 'FAIL',
        'POST /api/crm/leads/:id/trial -> auto TRIAL_ATTENDED',
        `score=${rTrial.json?.data?.entryTestScore}`
      );
    } else {
      record('FAIL', 'POST /api/crm/leads', rLead.json?.message);
    }
  }

  // =========================================================================
  // SUITE 5: MOD-POS & RECEIPT VERIFICATION
  // =========================================================================
  suite('5. MOD-POS & RECEIPT VERIFICATION (Checkout, Discount, Proof, Bank Confirm, Cash)');

  // 5.1 Cash Checkout from Lead + Discount + Product stock deduction
  {
    const courseFee = Number(ctx.testCourse.tuitionFee); // 2,500,000
    const prodFee = 150000 * 2; // 300,000
    const discount = 200000;
    const expectedFinal = courseFee + prodFee - discount; // 2,600,000

    const rCheckout = await req('POST', '/api/pos/checkout', {
      token: ctx.tokens.sale,
      body: {
        branchId: ctx.branch.id,
        leadId: ctx.testLead.id,
        courseId: ctx.testCourse.id,
        classId: ctx.testClass?.id,
        products: [{ productId: ctx.testProduct.id, quantity: 2, unitPrice: 150000 }],
        discountAmount: discount,
        discountType: 'SCHOLARSHIP',
        discountRate: 7.14,
        discountReason: 'Học bổng đầu vào Test E2E',
        initialPaymentMethod: 'CASH',
        createdById: ctx.users.sale.id,
        cashierName: ctx.users.sale.fullName,
      },
    });

    if (rCheckout.ok && rCheckout.json.data?.id) {
      ctx.cashOrder = rCheckout.json.data;
      const mathOk = Number(ctx.cashOrder.finalTotal) === expectedFinal && Number(ctx.cashOrder.paidAmount) === expectedFinal && Number(ctx.cashOrder.remainingDebt) === 0;
      record(
        mathOk ? 'PASS' : 'FAIL',
        'POST /api/pos/checkout (Lead -> Student + Cash + Scholarship + Product)',
        `order=${ctx.cashOrder.orderCode}, final=${ctx.cashOrder.finalTotal}, expected=${expectedFinal}`
      );

      // Check QR string dynamically reads from SystemConfig/ENV
      await req('PUT', '/api/core/configs/VIETQR_ACCOUNT_NO', {
        token: ctx.tokens.admin,
        body: { value: '8888999900', description: 'STK VietQR test động', category: 'POS' },
      });
      const rFmtCheck = await req('POST', '/api/plugin/zalo/format-message', {
        token: ctx.tokens.admin,
        body: { type: 'TUITION_REMINDER', studentName: 'Test', amount: 1000000 },
      });
      if (rFmtCheck.json?.content?.includes('8888999900')) {
        record('PASS', 'VietQR & Zalo template dynamically read bank config from SystemConfig');
      } else {
        record('FAIL', 'VietQR / Zalo still hardcoded bank account');
      }
      await req('DELETE', '/api/core/configs/VIETQR_ACCOUNT_NO', { token: ctx.tokens.admin });

      // Check stock deducted from 30 -> 28
      const rProds = await req('GET', `/api/inventory/products?branchId=${ctx.branch.id}`, { token: ctx.tokens.admin });
      const prodNow = rProds.json?.data?.find((p) => p.id === ctx.testProduct.id);
      const qtyNow = prodNow?.branchStocks?.[0]?.quantity;
      record(qtyNow === 28 ? 'PASS' : 'FAIL', 'POS Checkout auto-deducts BranchStock (30 -> 28)', `quantity=${qtyNow}`);

      // Check Enrollment created by POS
      const rEnr = await req('GET', `/api/academic/enrollments?studentId=${ctx.cashOrder.studentId}`, { token: ctx.tokens.admin });
      ctx.posEnrollment = rEnr.json?.data?.[0];
      if (ctx.posEnrollment) {
        if (ctx.posEnrollment.totalSessions !== 16) {
          record(
            'WARN',
            'BUG: POS Checkout hardcodes Enrollment.totalSessions=24 instead of course.totalSessions',
            `Course has 16 sessions, Enrollment got ${ctx.posEnrollment.totalSessions}`
          );
        } else {
          record('PASS', 'POS Enrollment inherits course.totalSessions');
        }
        if (!ctx.posEnrollment.assignedTeacherId) {
          record(
            'WARN',
            'BUG: POS Checkout leaves Enrollment.assignedTeacherId = null',
            'Dù đã chọn lớp (classId), assignedTeacherId không được gán từ lớp -> KPI lên khóa đúng hạn cho GV có thể không được tính!'
          );
        } else {
          record('PASS', 'POS Enrollment sets assignedTeacherId');
        }
      }
    } else {
      record('FAIL', 'POST /api/pos/checkout (Cash)', rCheckout.json?.message);
    }
  }

  // 5.2 Combo Bank Transfer Checkout with 2 Installments + Proof Upload + Verification + Bank Confirm + Cash Pay
  {
    const comboPrice = Number(ctx.combo.comboPrice);
    const inst1Amt = Math.round(comboPrice * 0.6);
    const inst2Amt = comboPrice - inst1Amt;

    const rComboOrder = await req('POST', '/api/pos/checkout', {
      token: ctx.tokens.accountant,
      body: {
        branchId: ctx.branch.id,
        newStudentInfo: {
          fullName: 'Bé Gia Bảo Combo Test',
          parentName: 'Anh Hùng Test',
          parentPhone: `0977${Date.now().toString().slice(-6)}`,
          gender: 'Nam',
        },
        comboId: ctx.combo.id,
        classId: ctx.existingClass?.id,
        initialPaymentMethod: 'BANK_TRANSFER',
        createdById: ctx.users.accountant.id,
        cashierName: ctx.users.accountant.fullName,
        installments: [
          { installmentNo: 1, amount: inst1Amt, dueDate: new Date().toISOString(), isPaidNow: false },
          { installmentNo: 2, amount: inst2Amt, dueDate: new Date(Date.now() + 30 * 86400000).toISOString(), isPaidNow: false },
        ],
      },
    });

    if (rComboOrder.ok && rComboOrder.json.data?.installments?.length === 2) {
      ctx.comboOrder = rComboOrder.json.data;
      const [inst1, inst2] = ctx.comboOrder.installments;
      record('PASS', 'POST /api/pos/checkout (Combo + 2 Bank Installments)', `order=${ctx.comboOrder.orderCode}`);

      // Upload valid PNG (minimal 1x1 PNG binary)
      const pngBytes = Buffer.from(
        '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
        'hex'
      );
      const fdOk = new FormData();
      fdOk.append('receipt', new Blob([pngBytes], { type: 'image/png' }), 'test-receipt.png');
      const rUpOk = await req('POST', '/api/pos/upload-receipt', { token: ctx.tokens.accountant, formData: fdOk });
      record(rUpOk.ok && rUpOk.json?.url ? 'PASS' : 'FAIL', 'POST /api/pos/upload-receipt (valid PNG)', rUpOk.json?.url);

      // Upload invalid file (.txt) -> must be rejected (400)
      const fdBad = new FormData();
      fdBad.append('receipt', new Blob(['hello'], { type: 'text/plain' }), 'malicious.txt');
      const rUpBad = await req('POST', '/api/pos/upload-receipt', { token: ctx.tokens.accountant, formData: fdBad });
      record(rUpBad.status === 400 ? 'PASS' : 'FAIL', 'POST /api/pos/upload-receipt rejects non-image (.txt)', `status=${rUpBad.status}`);

      // Submit proof on installment 1 -> auto PASSED & provisional
      const uniqueRef = `FT${Date.now()}`;
      const rProof = await req('POST', `/api/pos/installments/${inst1.id}/submit-proof`, {
        token: ctx.tokens.accountant,
        body: {
          proofImageUrl: rUpOk.json?.url || '/uploads/receipts/mock.png',
          transactionRef: uniqueRef,
          transferAmount: inst1Amt,
        },
      });
      record(
        rProof.ok && rProof.json.isProvisionallyApproved === true ? 'PASS' : 'FAIL',
        'POST /api/pos/installments/:id/submit-proof (auto-verify PASSED)',
        `autoStatus=${rProof.json?.checkResults?.autoStatus}`
      );

      // Test reject provisional then re-confirm
      const rRej = await req('POST', `/api/pos/installments/${inst1.id}/reject-provisional`, {
        token: ctx.tokens.accountant,
        body: { accountantName: ctx.users.accountant.fullName, reason: 'Test hủy tạm' },
      });
      record(rRej.ok && rRej.json.data?.isProvisionallyApproved === false ? 'PASS' : 'FAIL', 'POST /api/pos/installments/:id/reject-provisional');

      // Confirm bank received on inst1
      const rConfirm = await req('POST', `/api/pos/installments/${inst1.id}/confirm-bank-received`, {
        token: ctx.tokens.accountant,
        body: { accountantName: ctx.users.accountant.fullName, transactionRef: uniqueRef },
      });
      record(rConfirm.ok && rConfirm.json.data?.status === 'PAID' ? 'PASS' : 'FAIL', 'POST /api/pos/installments/:id/confirm-bank-received');

      // Duplicate transactionRef anti-fraud check on inst2
      const rDup = await req('POST', `/api/pos/installments/${inst2.id}/submit-proof`, {
        token: ctx.tokens.accountant,
        body: {
          proofImageUrl: rUpOk.json?.url || '/uploads/receipts/mock.png',
          transactionRef: uniqueRef,
          transferAmount: inst2Amt,
        },
      });
      record(
        rDup.ok && rDup.json?.checkResults?.autoStatus === 'FLAGGED_DUPLICATE' ? 'PASS' : 'FAIL',
        'Anti-fraud: Duplicate transactionRef flagged as FLAGGED_DUPLICATE',
        `autoStatus=${rDup.json?.checkResults?.autoStatus}`
      );

      // Pay inst2 by Cash -> order should become PAID, debt = 0
      const rCash2 = await req('POST', `/api/pos/installments/${inst2.id}/pay-cash`, {
        token: ctx.tokens.accountant,
        body: { cashierName: ctx.users.accountant.fullName, receivedAmount: inst2Amt },
      });
      const rOrders = await req('GET', `/api/pos/orders?studentId=${ctx.comboOrder.studentId}`, { token: ctx.tokens.accountant });
      const finalComboOrder = rOrders.json?.data?.find((o) => o.id === ctx.comboOrder.id);
      record(
        rCash2.ok && finalComboOrder?.paymentStatus === 'PAID' && Number(finalComboOrder?.remainingDebt) === 0 ? 'PASS' : 'FAIL',
        'POST /api/pos/installments/:id/pay-cash -> Order PAID (debt=0)',
        `status=${finalComboOrder?.paymentStatus}, debt=${finalComboOrder?.remainingDebt}`
      );

      // Double pay guard
      const rDoublePay = await req('POST', `/api/pos/installments/${inst2.id}/pay-cash`, {
        token: ctx.tokens.accountant,
        body: { cashierName: ctx.users.accountant.fullName },
      });
      record(rDoublePay.status === 400 ? 'PASS' : 'FAIL', 'Guard: Double pay-cash rejected (400)', `status=${rDoublePay.status}`);
    } else {
      record('FAIL', 'POST /api/pos/checkout (Combo)', rComboOrder.json?.message);
    }
  }

  // 5.3 Test double-count paidAmount bug on single-installment checkout with proofImageUrl + confirm-bank-received
  {
    const rSingle = await req('POST', '/api/pos/checkout', {
      token: ctx.tokens.sale,
      body: {
        branchId: ctx.branch.id,
        studentId: ctx.cashOrder.studentId,
        courseId: ctx.course.id,
        initialPaymentMethod: 'BANK_TRANSFER',
        proofImageUrl: '/uploads/receipts/test-proof.png',
        transactionRef: `SINGLE-${Date.now()}`,
        createdById: ctx.users.sale.id,
      },
    });
    if (rSingle.ok && rSingle.json.data?.installments?.[0]) {
      const inst = rSingle.json.data.installments[0];
      const origTotal = Number(rSingle.json.data.finalTotal);
      const rConfirm2 = await req('POST', `/api/pos/installments/${inst.id}/confirm-bank-received`, {
        token: ctx.tokens.accountant,
        body: { accountantName: 'Kế toán trưởng' },
      });
      const rOrdCheck = await req('GET', `/api/pos/orders?studentId=${ctx.cashOrder.studentId}`, { token: ctx.tokens.accountant });
      const ordNow = rOrdCheck.json?.data?.find((o) => o.id === rSingle.json.data.id);
      if (rConfirm2.ok && Number(ordNow?.paidAmount) > origTotal) {
        record(
          'FAIL',
          'BUG: Double-counting Order.paidAmount on single-installment bank proof checkout + confirm!',
          `finalTotal=${origTotal}, paidAmount became ${ordNow.paidAmount} (x2!)`
        );
      } else {
        record('PASS', 'Single-installment bank proof checkout does not double-count paidAmount');
      }
    }
  }

  // =========================================================================
  // SUITE 6: MOD-ACADEMIC (In-Progress, Reservation, Resume, Assessments, Combo Activation)
  // =========================================================================
  suite('6. MOD-ACADEMIC (In-Progress, Reservation, Resume, Assessments, Combo Next)');

  // 6.1 In-progress enrollment migration
  {
    const rInProg = await req('POST', '/api/academic/enrollments/in-progress', {
      token: ctx.tokens.academic,
      body: {
        branchId: ctx.branch.id,
        fullName: 'Bé Ngọc Hân Đang Học',
        parentName: 'Chị Mai',
        parentPhone: `0966${Date.now().toString().slice(-6)}`,
        courseId: ctx.course.id,
        classId: ctx.testClass?.id,
        teacherId: ctx.users.teacher.id,
        totalSessions: 24,
        attendedSessions: 10,
        makeupPendingSessions: 2,
        startDate: new Date(Date.now() - 35 * 86400000).toISOString(),
        entryScore: 8.0,
        entryComment: 'Test đầu vào tốt',
      },
    });
    if (rInProg.ok && rInProg.json.data?.id) {
      ctx.inProgEnrollment = rInProg.json.data;
      const remOk = ctx.inProgEnrollment.remainingSessions === 12; // 24 - 10 - 2
      record(
        remOk ? 'PASS' : 'FAIL',
        'POST /api/academic/enrollments/in-progress',
        `attended=${ctx.inProgEnrollment.attendedSessions}, makeup=${ctx.inProgEnrollment.makeupPendingSessions}, remaining=${ctx.inProgEnrollment.remainingSessions}`
      );
    } else {
      record('FAIL', 'POST /api/academic/enrollments/in-progress', rInProg.json?.message);
    }
  }

  // 6.2 Reservation > 90 days rejected & <= 90 days accepted + Resume
  if (ctx.inProgEnrollment) {
    const start = new Date();
    const end100 = new Date(Date.now() + 100 * 86400000);
    const rResBad = await req('POST', `/api/academic/enrollments/${ctx.inProgEnrollment.id}/reservation`, {
      token: ctx.tokens.academic,
      body: { startDate: start.toISOString(), endDate: end100.toISOString(), reason: 'Về quê dài ngày' },
    });
    record(rResBad.status === 400 ? 'PASS' : 'FAIL', 'Guard: Reservation > 90 days rejected (400)', `status=${rResBad.status}`);

    const end15 = new Date(Date.now() + 15 * 86400000);
    const rResOk = await req('POST', `/api/academic/enrollments/${ctx.inProgEnrollment.id}/reservation`, {
      token: ctx.tokens.academic,
      body: { startDate: start.toISOString(), endDate: end15.toISOString(), reason: 'Nghỉ ốm 15 ngày' },
    });
    if (rResOk.ok && rResOk.json.data?.id) {
      record('PASS', 'POST /api/academic/enrollments/:id/reservation (15 days)');
      const rResume = await req('POST', `/api/academic/reservations/${rResOk.json.data.id}/resume`, {
        token: ctx.tokens.academic,
      });
      record(rResume.ok ? 'PASS' : 'FAIL', 'POST /api/academic/reservations/:id/resume', `actualDays=${rResume.json?.actualDays}`);
    } else {
      record('FAIL', 'POST /api/academic/enrollments/:id/reservation (15 days)', rResOk.json?.message);
    }
  }

  // 6.3 Assessments (Entry, Midterm, Final PASS) + Combo Course #2 Activation
  if (ctx.comboOrder) {
    const rComboEnrs = await req('GET', `/api/academic/enrollments?studentId=${ctx.comboOrder.studentId}`, { token: ctx.tokens.academic });
    const enr1 = rComboEnrs.json?.data?.find((e) => e.sequenceInCombo === 1);
    if (enr1) {
      // Try activate next combo BEFORE passing final test -> must fail 400
      const rActEarly = await req('POST', `/api/academic/enrollments/${enr1.id}/activate-next-combo`, {
        token: ctx.tokens.academic,
        body: { newClassId: ctx.existingClass?.id },
      });
      record(rActEarly.status === 400 ? 'PASS' : 'FAIL', 'Guard: Activate Combo #2 blocked before Final PASS (400)', `status=${rActEarly.status}`);

      // Submit FINAL_TEST PASS
      const rAss = await req('POST', `/api/academic/enrollments/${enr1.id}/assessments`, {
        token: ctx.tokens.teacher,
        body: {
          teacherId: ctx.users.teacher.id,
          testType: 'FINAL_TEST',
          sessionNumber: 24,
          score: 9.5,
          evaluationDetails: 'Xuất sắc, đủ điều kiện lên cấp',
          isPassed: true,
        },
      });
      record(rAss.ok ? 'PASS' : 'FAIL', 'POST /api/academic/enrollments/:id/assessments (FINAL_TEST PASS)');

      // Activate Combo Course #2
      const rActOk = await req('POST', `/api/academic/enrollments/${enr1.id}/activate-next-combo`, {
        token: ctx.tokens.academic,
        body: { newClassId: ctx.existingClass?.id },
      });
      record(
        rActOk.ok && rActOk.json.data?.status === 'ACTIVE' ? 'PASS' : 'FAIL',
        'POST /api/academic/enrollments/:id/activate-next-combo (Course #2 ACTIVE)',
        rActOk.json?.message
      );
    }
  }

  // =========================================================================
  // SUITE 7: MOD-ATTENDANCE (Teacher Mobile: Sessions, GPS Lock, Submit, Double Submit)
  // =========================================================================
  suite('7. MOD-ATTENDANCE (Sessions, GPS Check-in, Attendance Submit & Edge Cases)');

  {
    const rSessionsDate = await req('GET', `/api/attendance/sessions?teacherId=${ctx.users.teacher.id}&date=2099-01-01`, {
      token: ctx.tokens.teacher,
    });
    if (rSessionsDate.ok && rSessionsDate.json.data?.length === 0) {
      record('PASS', 'GET /api/attendance/sessions respects ?date= filter (0 sessions on 2099-01-01)');
    } else {
      record(
        'FAIL',
        'BUG: GET /api/attendance/sessions ignores ?date= query param',
        `Asked for date=2099-01-01, still returned ${rSessionsDate.json?.data?.length} sessions!`
      );
    }

    const rSessions = await req('GET', `/api/attendance/sessions?teacherId=${ctx.users.teacher.id}`, {
      token: ctx.tokens.teacher,
    });

    // Find a session in ctx.testClass that has ctx.inProgEnrollment
    const targetSess = rSessions.json?.data?.find(
      (s) => s.classId === ctx.testClass?.id && s.sessionNumber === 11
    ) || rSessions.json?.data?.[0];

    if (targetSess && ctx.inProgEnrollment) {
      // 7.1 Submit attendance BEFORE GPS check-in -> must fail 403
      const rLocked = await req('POST', `/api/attendance/sessions/${targetSess.id}/submit-attendance`, {
        token: ctx.tokens.teacher,
        body: {
          records: [
            {
              studentId: ctx.inProgEnrollment.studentId,
              enrollmentId: ctx.inProgEnrollment.id,
              status: 'PRESENT',
              teacherComment: 'Test lock',
            },
          ],
        },
      });
      record(rLocked.status === 403 ? 'PASS' : 'FAIL', 'Guard: Submit attendance blocked before valid GPS check-in (403)', `status=${rLocked.status}`);

      // 7.2 GPS Check-in FAR away (HCMC vs Hanoi)
      const rFar = await req('POST', `/api/attendance/sessions/${targetSess.id}/checkin-gps`, {
        token: ctx.tokens.teacher,
        body: { lat: 10.762622, lng: 106.660172 },
      });
      record(
        rFar.ok && rFar.json.isGpsValid === false ? 'PASS' : 'FAIL',
        'GPS Check-in far away rejected (isGpsValid=false)',
        `distance=${rFar.json?.distanceMeters}m`
      );

      // 7.3 GPS Check-in AT branch (21.033333, 105.799999)
      const rNear = await req('POST', `/api/attendance/sessions/${targetSess.id}/checkin-gps`, {
        token: ctx.tokens.teacher,
        body: { lat: Number(ctx.branch.gpsLatitude), lng: Number(ctx.branch.gpsLongitude) },
      });
      record(
        rNear.ok && rNear.json.isGpsValid === true ? 'PASS' : 'FAIL',
        'GPS Check-in at branch accepted (isGpsValid=true)',
        `distance=${rNear.json?.distanceMeters}m`
      );

      // Check enrollment remaining before submit
      const rEnrBefore = await req('GET', `/api/academic/enrollments/${ctx.inProgEnrollment.id}`, { token: ctx.tokens.teacher });
      const remBefore = rEnrBefore.json?.data?.remainingSessions;

      // 7.4 Submit attendance
      const rSub1 = await req('POST', `/api/attendance/sessions/${targetSess.id}/submit-attendance`, {
        token: ctx.tokens.teacher,
        body: {
          records: [
            {
              studentId: ctx.inProgEnrollment.studentId,
              enrollmentId: ctx.inProgEnrollment.id,
              status: 'PRESENT',
              teacherComment: 'Bé học rất tập trung!',
              parentPhone: ctx.inProgEnrollment.student?.parentPhone,
              studentName: ctx.inProgEnrollment.student?.fullName,
            },
          ],
        },
      });
      const rEnrAfter1 = await req('GET', `/api/academic/enrollments/${ctx.inProgEnrollment.id}`, { token: ctx.tokens.teacher });
      const remAfter1 = rEnrAfter1.json?.data?.remainingSessions;
      record(
        rSub1.ok && remAfter1 === remBefore - 1 ? 'PASS' : 'FAIL',
        'POST /api/attendance/sessions/:id/submit-attendance (deducts 1 session)',
        `remaining: ${remBefore} -> ${remAfter1}`
      );

      // 7.5 Re-submit attendance on SAME session (e.g. teacher edits comment) -> check double-deduction bug!
      const rSub2 = await req('POST', `/api/attendance/sessions/${targetSess.id}/submit-attendance`, {
        token: ctx.tokens.teacher,
        body: {
          records: [
            {
              studentId: ctx.inProgEnrollment.studentId,
              enrollmentId: ctx.inProgEnrollment.id,
              status: 'PRESENT',
              teacherComment: 'Sửa lại nhận xét buổi học',
            },
          ],
        },
      });
      const rEnrAfter2 = await req('GET', `/api/academic/enrollments/${ctx.inProgEnrollment.id}`, { token: ctx.tokens.teacher });
      const remAfter2 = rEnrAfter2.json?.data?.remainingSessions;
      if (rSub2.ok && remAfter2 < remAfter1) {
        record(
          'FAIL',
          'BUG: Re-submitting attendance on same session DOUBLE-DEDUCTS remainingSessions!',
          `remaining dropped again: ${remAfter1} -> ${remAfter2}`
        );
      } else {
        record('PASS', 'Re-submitting attendance is idempotent (no double deduction)');
      }
    }
  }

  // =========================================================================
  // SUITE 8: MOD-FUND (Sổ Quỹ Thu Chi & Tạm Ứng Lương)
  // =========================================================================
  suite('8. MOD-FUND (Cash Book, Misc Receipts/Payments, Salary Advance)');

  {
    const rSumBefore = await req('GET', `/api/fund/summary?month=${CUR_MONTH}&year=${CUR_YEAR}`, { token: ctx.tokens.accountant });
    if (rSumBefore.ok) {
      const d = rSumBefore.json.data;
      record('PASS', 'GET /api/fund/summary', `cash=${d.liveCashBalance}, bank=${d.liveBankBalance}, periodReceipts=${d.period.totalReceipts}`);
      if (d.liveTotalBalance > 0 && d.period.totalReceipts === 0) {
        record(
          'WARN',
          'BUG: Fund Summary period.totalReceipts excludes POS student tuition payments!',
          `liveTotalBalance=${d.liveTotalBalance} (gồm học phí) nhưng period.totalReceipts=${d.period.totalReceipts} (không gồm học phí)`
        );
      }
    } else {
      record('FAIL', 'GET /api/fund/summary', rSumBefore.json?.message);
    }

    // Validation: negative amount
    const rNegAmt = await req('POST', '/api/fund/transactions', {
      token: ctx.tokens.accountant,
      body: {
        type: 'PAYMENT',
        category: 'CHI_KHAC',
        amount: -100000,
        paymentMethod: 'CASH',
        branchId: ctx.branch.id,
        recipientName: 'Test',
        description: 'Invalid negative',
      },
    });
    record(rNegAmt.status === 400 ? 'PASS' : 'FAIL', 'Guard: Fund rejects negative amount (400)', `status=${rNegAmt.status}`);

    // Validation: TAM_UNG_LUONG without userId
    const rAdvBad = await req('POST', '/api/fund/transactions', {
      token: ctx.tokens.accountant,
      body: {
        type: 'PAYMENT',
        category: 'TAM_UNG_LUONG',
        amount: 2000000,
        paymentMethod: 'CASH',
        branchId: ctx.branch.id,
        recipientName: 'No user',
        description: 'Missing userId',
      },
    });
    record(rAdvBad.status === 400 ? 'PASS' : 'FAIL', 'Guard: Salary Advance requires userId & month/year (400)', `status=${rAdvBad.status}`);

    // Create Misc Receipt (Cash +1,000,000)
    const rRec = await req('POST', '/api/fund/transactions', {
      token: ctx.tokens.accountant,
      body: {
        type: 'RECEIPT',
        category: 'THU_KHAC',
        amount: 1000000,
        paymentMethod: 'CASH',
        branchId: ctx.branch.id,
        recipientName: 'Đối tác thuê phòng',
        description: 'Thu tiền cho thuê phòng hội thảo cuối tuần',
        createdById: ctx.users.accountant.id,
      },
    });
    record(rRec.status === 201 && rRec.json.data?.code?.startsWith('PT-') ? 'PASS' : 'FAIL', 'POST /api/fund/transactions (Misc Receipt PT-...)', rRec.json?.data?.code);

    // Create Salary Advance for Teacher (Cash -1,500,000) for current month/year
    const rAdv = await req('POST', '/api/fund/transactions', {
      token: ctx.tokens.accountant,
      body: {
        type: 'PAYMENT',
        category: 'TAM_UNG_LUONG',
        amount: 1500000,
        paymentMethod: 'CASH',
        branchId: ctx.branch.id,
        recipientName: ctx.users.teacher.fullName,
        userId: ctx.users.teacher.id,
        targetMonth: CUR_MONTH,
        targetYear: CUR_YEAR,
        description: `Tạm ứng lương tháng ${CUR_MONTH}/${CUR_YEAR}`,
        createdById: ctx.users.accountant.id,
      },
    });
    ctx.advanceVoucher = rAdv.json?.data;
    record(rAdv.status === 201 && ctx.advanceVoucher?.code?.startsWith('TU-') ? 'PASS' : 'FAIL', 'POST /api/fund/transactions (Salary Advance TU-...)', ctx.advanceVoucher?.code);

    // Create & Delete a test voucher
    const rTmp = await req('POST', '/api/fund/transactions', {
      token: ctx.tokens.accountant,
      body: {
        type: 'PAYMENT',
        category: 'VAN_PHONG_PHAM',
        amount: 250000,
        paymentMethod: 'BANK_TRANSFER',
        branchId: ctx.branch.id,
        recipientName: 'Nhà sách Fahasa',
        description: 'Mua giấy in phiếu thu',
      },
    });
    if (rTmp.ok) {
      const rDel = await req('DELETE', `/api/fund/transactions/${rTmp.json.data.id}`, { token: ctx.tokens.accountant });
      record(rDel.ok ? 'PASS' : 'FAIL', 'DELETE /api/fund/transactions/:id (regular voucher)');
    }
  }

  // =========================================================================
  // SUITE 9: MOD-PAYROLL (Calculate, Advance Deduction, Custom Item, Approve, Disburse -> Auto Fund Voucher)
  // =========================================================================
  suite('9. MOD-PAYROLL (Auto Calc, Advance Deduction, Approve, Disburse -> Sổ Quỹ)');

  {
    const rCalc = await req('POST', '/api/payroll/calculate', {
      token: ctx.tokens.accountant,
      body: { month: CUR_MONTH, year: CUR_YEAR },
    });
    if (rCalc.ok && Array.isArray(rCalc.json.data) && rCalc.json.data.length > 0) {
      const teacherPayroll = rCalc.json.data.find((p) => p.userId === ctx.users.teacher.id);
      const salePayroll = rCalc.json.data.find((p) => p.userId === ctx.users.sale.id);
      ctx.teacherPayroll = teacherPayroll;
      ctx.salePayroll = salePayroll;

      record('PASS', `POST /api/payroll/calculate (${CUR_MONTH}/${CUR_YEAR})`, `count=${rCalc.json.data.length} staff`);

      // Verify Salary Advance 1,500,000 was automatically deducted for Teacher!
      if (teacherPayroll && Number(teacherPayroll.totalDeductions) === 1500000) {
        record('PASS', 'Payroll auto-deducts Salary Advance (1,500,000 đ) from Teacher Net Salary', `netSalary=${teacherPayroll.netSalary}`);
      } else {
        record('FAIL', 'Payroll auto-deducts Salary Advance', `expected 1500000, got ${teacherPayroll?.totalDeductions}`);
      }

      // Verify Sale NEW_STUDENT_BONUS from POS order
      if (salePayroll && salePayroll.newStudentCount >= 1 && Number(salePayroll.newStudentBonusAmount) >= 200000) {
        record('PASS', 'Payroll auto-awards NEW_STUDENT_BONUS to Sale who closed POS order', `count=${salePayroll.newStudentCount}, bonus=${salePayroll.newStudentBonusAmount}`);
      } else {
        record('WARN', 'Payroll NEW_STUDENT_BONUS for Sale', `count=${salePayroll?.newStudentCount}, bonus=${salePayroll?.newStudentBonusAmount}`);
      }

      // Add custom bonus item (+500,000)
      if (teacherPayroll) {
        const netBefore = Number(teacherPayroll.netSalary);
        const rItem = await req('POST', `/api/payroll/${teacherPayroll.id}/items`, {
          token: ctx.tokens.accountant,
          body: { title: 'Thưởng chuyên cần Test', amount: 500000, isDeduction: false, note: 'Test E2E' },
        });
        const rGetP = await req('GET', `/api/payroll?month=${CUR_MONTH}&year=${CUR_YEAR}`, { token: ctx.tokens.accountant });
        const tpAfterItem = rGetP.json?.data?.find((p) => p.id === teacherPayroll.id);
        record(
          rItem.ok && Number(tpAfterItem?.netSalary) === netBefore + 500000 ? 'PASS' : 'FAIL',
          'POST /api/payroll/:id/items (+500,000 bonus updates netSalary)',
          `${netBefore} -> ${tpAfterItem?.netSalary}`
        );

        // Approve
        const rApp = await req('PATCH', `/api/payroll/${teacherPayroll.id}/approve`, { token: ctx.tokens.admin });
        record(rApp.ok && rApp.json.data?.status === 'APPROVED' ? 'PASS' : 'FAIL', 'PATCH /api/payroll/:id/approve');

        // Disburse -> Auto create PC-LUONG voucher in Sổ Quỹ
        const rDis = await req('POST', `/api/payroll/${teacherPayroll.id}/disburse`, {
          token: ctx.tokens.accountant,
          body: { paymentMethod: 'BANK_TRANSFER', cashierName: ctx.users.accountant.fullName, bankAccountInfo: 'MB Bank 99998888' },
        });
        const voucher = rDis.json?.data?.voucher;
        record(
          rDis.ok && rDis.json.data?.payroll?.status === 'PAID' && voucher?.code?.startsWith('PC-LUONG-') ? 'PASS' : 'FAIL',
          'POST /api/payroll/:id/disburse -> PAID + Auto PC-LUONG voucher',
          `voucher=${voucher?.code}, amount=${voucher?.amount}`
        );

        // Guard: Double disburse rejected
        const rDis2 = await req('POST', `/api/payroll/${teacherPayroll.id}/disburse`, {
          token: ctx.tokens.accountant,
          body: { paymentMethod: 'CASH' },
        });
        record(rDis2.status === 400 ? 'PASS' : 'FAIL', 'Guard: Double payroll disburse rejected (400)', `status=${rDis2.status}`);

        // Guard: Deleting PAID payroll voucher in Sổ Quỹ must be rejected!
        if (voucher?.id) {
          const rDelLocked = await req('DELETE', `/api/fund/transactions/${voucher.id}`, { token: ctx.tokens.accountant });
          record(rDelLocked.status === 400 ? 'PASS' : 'FAIL', 'Guard: Cannot delete PC-LUONG voucher linked to PAID payroll (400)', `status=${rDelLocked.status}`);
        }

        // CRITICAL TEST: Recalculating payroll overwrites already PAID payroll and wipes custom items!
        const rRecalc = await req('POST', '/api/payroll/calculate', {
          token: ctx.tokens.accountant,
          body: { month: CUR_MONTH, year: CUR_YEAR },
        });
        const tpAfterRecalc = rRecalc.json?.data?.find((p) => p.id === teacherPayroll.id);
        const stillHasManualItem = tpAfterRecalc?.items?.some((i) => i.title === 'Thưởng chuyên cần Test');
        if (!stillHasManualItem || Number(tpAfterRecalc?.netSalary) !== Number(voucher?.amount)) {
          record(
            'FAIL',
            'BUG: POST /api/payroll/calculate overwrites ALREADY-PAID payroll & wipes manual bonus items!',
            `Paid voucher=${voucher?.amount}, netSalary after recalc=${tpAfterRecalc?.netSalary}, manualItemKept=${stillHasManualItem}`
          );
        } else {
          record('PASS', 'Recalculate payroll preserves PAID payroll & manual items');
        }
      }

      // Batch disburse on Sale payroll
      if (salePayroll) {
        const rBatch = await req('POST', '/api/payroll/disburse-batch', {
          token: ctx.tokens.accountant,
          body: { payrollIds: [salePayroll.id], paymentMethod: 'CASH', cashierName: ctx.users.accountant.fullName },
        });
        record(rBatch.ok ? 'PASS' : 'FAIL', 'POST /api/payroll/disburse-batch', rBatch.json?.message);
      }
    } else {
      record('FAIL', 'POST /api/payroll/calculate', rCalc.json?.message);
    }
  }

  // =========================================================================
  // SUITE 10: MOD-DASHBOARD (Periods, Role Scope, Staff Targets, Leaderboard)
  // =========================================================================
  suite('10. MOD-DASHBOARD (Metrics, Periods, Staff Targets & Leaderboard)');

  {
    // Save staff targets batch
    const rBatchTgt = await req('POST', '/api/dashboard/staff-targets/batch', {
      token: ctx.tokens.admin,
      body: {
        month: CUR_MONTH,
        year: CUR_YEAR,
        targets: [
          { userId: ctx.users.sale.id, targetRevenue: 50000000, targetNewStudents: 15, note: 'KPI Sale' },
          { userId: ctx.users.teacher.id, targetRevenue: 30000000, targetNewStudents: 10, note: 'KPI GV' },
        ],
      },
    });
    record(rBatchTgt.ok ? 'PASS' : 'FAIL', 'POST /api/dashboard/staff-targets/batch', rBatchTgt.json?.message);

    // Check all periods
    for (const p of ['day', 'week', 'month', 'year']) {
      const rM = await req('GET', `/api/dashboard/metrics?period=${p}`, { token: ctx.tokens.admin });
      record(rM.ok && rM.json.data?.summary ? 'PASS' : 'FAIL', `GET /api/dashboard/metrics?period=${p}`, `rev=${rM.json?.data?.summary?.totalRevenue}`);
    }

    // Check Month aggregation from staff targets (50M + 30M = 80M; 15 + 10 = 25)
    const rMonth = await req('GET', `/api/dashboard/metrics?period=month`, { token: ctx.tokens.admin });
    const tgts = rMonth.json?.data?.summary?.targets;
    record(
      tgts?.monthlyTargetRevenue === 80000000 && tgts?.monthlyTargetNewStudents === 25 ? 'PASS' : 'FAIL',
      'Dashboard aggregates center target from staff targets (80Tr / 25 bé)',
      `got rev=${tgts?.monthlyTargetRevenue}, new=${tgts?.monthlyTargetNewStudents}`
    );

    // Check Sale leaderboard actualNewStudents (Sale closed 1 paid order in Suite 5!)
    const saleRow = rMonth.json?.data?.staffLeaderboard?.find((s) => s.userId === ctx.users.sale.id);
    if (saleRow && saleRow.actualRevenue > 0 && saleRow.actualNewStudents === 0) {
      record(
        'FAIL',
        'BUG: Dashboard Leaderboard shows actualNewStudents=0 for SALE/ADMIN who closed POS orders!',
        `Sale actualRevenue=${saleRow.actualRevenue}, actualNewStudents=${saleRow.actualNewStudents} (chỉ đếm assignedTeacherId/mainTeacherId)`
      );
    } else {
      record('PASS', 'Dashboard Leaderboard tracks Sale actualNewStudents', `rev=${saleRow?.actualRevenue}, new=${saleRow?.actualNewStudents}`);
    }

    // Check Teacher scope isolation
    const rTeacherDash = await req('GET', `/api/dashboard/metrics?period=month`, { token: ctx.tokens.teacher });
    record(
      rTeacherDash.ok && rTeacherDash.json.data?.meta?.isTeacherScope === true ? 'PASS' : 'FAIL',
      'Dashboard enforces teacher scope when logged in as TEACHER',
      `isTeacherScope=${rTeacherDash.json?.data?.meta?.isTeacherScope}`
    );
  }

  // =========================================================================
  // SUITE 11: MOD-PLUGIN (Zalo Formatter & Send Personal)
  // =========================================================================
  suite('11. MOD-PLUGIN (Zalo Message Formatter & Personal Link)');

  {
    const rFmt = await req('POST', '/api/plugin/zalo/format-message', {
      token: ctx.tokens.teacher,
      body: {
        type: 'TUITION_REMINDER',
        studentName: 'Bé Minh An',
        amount: 2500000,
        dueDate: '30/12/2026',
        orderCode: 'ORD-12345',
      },
    });
    record(rFmt.ok && rFmt.json.content?.includes('2.500.000') ? 'PASS' : 'FAIL', 'POST /api/plugin/zalo/format-message (TUITION_REMINDER)');

    const rSend = await req('POST', '/api/plugin/zalo/send-personal', {
      token: ctx.tokens.teacher,
      body: {
        parentPhone: '0988111222',
        messageContent: rFmt.json?.content || 'Test Zalo',
        studentName: 'Bé Minh An',
        messageType: 'TUITION_REMINDER',
      },
    });
    record(
      rSend.ok && rSend.json.zaloChatUrl === 'https://zalo.me/0988111222' ? 'PASS' : 'FAIL',
      'POST /api/plugin/zalo/send-personal',
      rSend.json?.zaloChatUrl
    );
  }

  // =========================================================================
  // SUMMARY
  // =========================================================================
  const passCount = results.filter((r) => r.status === 'PASS').length;
  const warnCount = results.filter((r) => r.status === 'WARN').length;
  const failCount = results.filter((r) => r.status === 'FAIL').length;

  console.log(`\n============================================================`);
  console.log(`📊 TỔNG KẾT KIỂM THỬ TOÀN DIỆN (ALL 11 MODULES)`);
  console.log(`   ✅ PASS: ${passCount}`);
  console.log(`   ⚠️ WARN: ${warnCount}`);
  console.log(`   ❌ FAIL: ${failCount}`);
  console.log(`   📋 TOTAL CHECKS: ${results.length}`);
  console.log(`============================================================\n`);

  if (failCount > 0 || warnCount > 0) {
    console.log('🔍 DANH SÁCH LỖI & CẢNH BÁO PHÁT HIỆN:');
    for (const r of results.filter((x) => x.status !== 'PASS')) {
      console.log(`  - [${r.status}] (${r.suite}) ${r.name}: ${r.detail}`);
    }
  }
}

run().catch((err) => {
  console.error('Fatal test runner error:', err);
  process.exit(1);
});
