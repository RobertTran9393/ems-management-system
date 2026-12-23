import { Router, Request, Response } from 'express';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import ExcelJS from 'exceljs';
import { prisma } from '../../lib/prisma';
import { requireAuth, requireRoles } from '../../middlewares/auth.middleware';
import { recordAuditLog } from '../../lib/audit';
import {
  AssessmentType,
  EnrollmentStatus,
  FundCategory,
  FundTransactionType,
  LeadStatus,
  PaymentMethod,
} from '@prisma/client';

export const openingImportRouter = Router();

const uploadExcel = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 }, // 10MB max
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (ext === '.xlsx' || ext === '.xls') {
      cb(null, true);
    } else {
      cb(new Error('Vui lòng chọn file Excel hợp lệ (.xlsx)'));
    }
  },
});

// ============================================================================
// HELPERS: Safe ExcelJS cell extraction, VN date & number parsing
// ============================================================================
function cellToString(cell: ExcelJS.Cell | undefined | null): string {
  if (!cell) return '';
  const v = cell.value as any;
  if (v === null || v === undefined) return '';
  if (v instanceof Date) {
    const dd = String(v.getDate()).padStart(2, '0');
    const mm = String(v.getMonth() + 1).padStart(2, '0');
    const yyyy = v.getFullYear();
    return `${dd}/${mm}/${yyyy}`;
  }
  if (typeof v === 'object') {
    if ('result' in v) {
      if (v.result === null || v.result === undefined) return '';
      if (typeof v.result === 'object' && 'error' in v.result) return '';
      return String(v.result).trim();
    }
    if ('richText' in v && Array.isArray(v.richText)) {
      return v.richText.map((r: any) => r.text || '').join('').trim();
    }
    if ('text' in v) return String(v.text || '').trim();
    if ('hyperlink' in v) return String(v.text || v.hyperlink || '').trim();
    return '';
  }
  return String(v).trim();
}

function cellToNumber(cell: ExcelJS.Cell | undefined | null): number {
  if (!cell) return 0;
  const raw = cell.value as any;
  if (typeof raw === 'number' && !Number.isNaN(raw)) return raw;
  if (raw && typeof raw === 'object' && typeof raw.result === 'number' && !Number.isNaN(raw.result)) {
    return raw.result;
  }
  const s = cellToString(cell).replace(/[^\d.-]/g, '');
  const n = Number(s);
  return Number.isFinite(n) ? n : 0;
}

function parseVnDate(cell: ExcelJS.Cell | undefined | null): Date | null {
  if (!cell || cell.value === null || cell.value === undefined) return null;
  const raw = cell.value as any;
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) return raw;
  const s = cellToString(cell);
  if (!s) return null;
  // DD/MM/YYYY or DD-MM-YYYY
  const m = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  if (m) {
    const day = Number(m[1]);
    const month = Number(m[2]) - 1;
    const year = Number(m[3]);
    const dt = new Date(year, month, day);
    return Number.isNaN(dt.getTime()) ? null : dt;
  }
  // YYYY-MM-DD
  const iso = s.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})$/);
  if (iso) {
    const dt = new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
    return Number.isNaN(dt.getTime()) ? null : dt;
  }
  const fallback = new Date(s);
  return Number.isNaN(fallback.getTime()) ? null : fallback;
}

function isSampleNote(note: string): boolean {
  const normalized = (note || '').trim().toLowerCase();
  return normalized.startsWith('mẫu -') || normalized.startsWith('mau -') || normalized.startsWith('mẫu:') || normalized.startsWith('ví dụ');
}

function normalizeStatus(val: string): string {
  const s = (val || '').trim().toUpperCase();
  if (!s || s === 'ACTIVE' || s.includes('ĐANG HỢP TÁC') || s.includes('HOẠT ĐỘNG')) return 'ACTIVE';
  return 'INACTIVE';
}

function addMonths(date: Date, months: number): Date {
  const d = new Date(date.getTime());
  d.setMonth(d.getMonth() + months);
  return d;
}

interface ParsedOpeningWorkbook {
  partners: Array<{
    rowNumber: number;
    code: string;
    name: string;
    group: string;
    branchCode: string;
    contactPerson: string;
    phone: string;
    email: string;
    taxCode: string;
    address: string;
    bankAccount: string;
    openingPayable: number;
    status: string;
    notes: string;
  }>;
  customers: Array<{
    rowNumber: number;
    code: string;
    branchCode: string;
    fullName: string;
    dob: Date | null;
    dobText: string;
    gender: string;
    parentName: string;
    parentPhone: string;
    zaloOrEmail: string;
    customerType: string;
    isLead: boolean;
    partnerCode: string;
    openingDebt: number;
    status: string;
    notes: string;
  }>;
  inventory: Array<{
    rowNumber: number;
    sku: string;
    name: string;
    category: string;
    unit: string;
    branchCode: string;
    costPrice: number;
    sellingPrice: number;
    openingQty: number;
    openingValue: number;
    partnerCode: string;
    stockDate: Date | null;
    notes: string;
  }>;
  enrollments: Array<{
    rowNumber: number;
    studentCode: string;
    branchCode: string;
    courseName: string;
    className: string;
    teacherName: string;
    startDate: Date | null;
    startDateText: string;
    totalSessions: number;
    attendedSessions: number;
    makeupPendingSessions: number;
    remainingSessions: number;
    entryScore: number | null;
    midtermScore: number | null;
    notes: string;
  }>;
  funds: Array<{
    rowNumber: number;
    code: string;
    branchCode: string;
    balanceType: string;
    title: string;
    amount: number;
    paymentMethodLabel: string;
    paymentMethod: PaymentMethod;
    bankAccountInfo: string;
    transactionDate: Date | null;
    transactionDateText: string;
    approvedBy: string;
    notes: string;
    isCashOrBank: boolean;
  }>;
  skippedSampleCount: number;
  warnings: string[];
  errors: string[];
}

async function parseOpeningExcel(buffer: Buffer, skipSampleRows: boolean): Promise<ParsedOpeningWorkbook> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer as any);

  const result: ParsedOpeningWorkbook = {
    partners: [],
    customers: [],
    inventory: [],
    enrollments: [],
    funds: [],
    skippedSampleCount: 0,
    warnings: [],
    errors: [],
  };

  // Helper: find worksheet by exact name or prefix
  const findSheet = (exact: string, altContains: string) =>
    wb.getWorksheet(exact) ||
    wb.worksheets.find((ws) => ws.name.toLowerCase().includes(altContains.toLowerCase()));

  // 1. Sheet 1_MaDoiTac (Data rows start at row 6)
  const ws1 = findSheet('1_MaDoiTac', 'doitac');
  if (ws1) {
    ws1.eachRow((row, rowNumber) => {
      if (rowNumber < 6) return;
      const code = cellToString(row.getCell(2));
      const name = cellToString(row.getCell(3));
      const notes = cellToString(row.getCell(14));
      if (!code && !name) return;
      if (skipSampleRows && isSampleNote(notes)) {
        result.skippedSampleCount++;
        return;
      }
      if (!code || !name) {
        result.errors.push(`Sheet 1_MaDoiTac dòng ${rowNumber}: Thiếu Mã đối tác hoặc Tên đối tác.`);
        return;
      }
      result.partners.push({
        rowNumber,
        code: code.toUpperCase(),
        name,
        group: cellToString(row.getCell(4)) || 'Khác',
        branchCode: cellToString(row.getCell(5)).toUpperCase(),
        contactPerson: cellToString(row.getCell(6)),
        phone: cellToString(row.getCell(7)),
        email: cellToString(row.getCell(8)),
        taxCode: cellToString(row.getCell(9)),
        address: cellToString(row.getCell(10)),
        bankAccount: cellToString(row.getCell(11)),
        openingPayable: Math.max(0, cellToNumber(row.getCell(12))),
        status: normalizeStatus(cellToString(row.getCell(13))),
        notes,
      });
    });
  }

  // 2. Sheet 2_MaKhachHang
  const ws2 = findSheet('2_MaKhachHang', 'khachhang');
  if (ws2) {
    ws2.eachRow((row, rowNumber) => {
      if (rowNumber < 6) return;
      const code = cellToString(row.getCell(2));
      const fullName = cellToString(row.getCell(4));
      const notes = cellToString(row.getCell(14));
      if (!code && !fullName) return;
      if (skipSampleRows && isSampleNote(notes)) {
        result.skippedSampleCount++;
        return;
      }
      const parentPhone = cellToString(row.getCell(8));
      if (!code || !fullName || !parentPhone) {
        result.errors.push(`Sheet 2_MaKhachHang dòng ${rowNumber}: Thiếu Mã KH/HV, Họ tên học viên hoặc SĐT phụ huynh.`);
        return;
      }
      const customerType = cellToString(row.getCell(10)) || 'Học viên đang học';
      const isLead =
        customerType.toLowerCase().includes('tiềm năng') ||
        customerType.toLowerCase().includes('crm') ||
        code.toUpperCase().startsWith('KH-');
      const dob = parseVnDate(row.getCell(5));
      result.customers.push({
        rowNumber,
        code: code.toUpperCase(),
        branchCode: cellToString(row.getCell(3)).toUpperCase(),
        fullName,
        dob,
        dobText: cellToString(row.getCell(5)),
        gender: cellToString(row.getCell(6)) || 'Khác',
        parentName: cellToString(row.getCell(7)) || fullName,
        parentPhone,
        zaloOrEmail: cellToString(row.getCell(9)),
        customerType,
        isLead,
        partnerCode: cellToString(row.getCell(11)).toUpperCase(),
        openingDebt: Math.max(0, cellToNumber(row.getCell(12))),
        status: normalizeStatus(cellToString(row.getCell(13))),
        notes,
      });
    });
  }

  // 3. Sheet 3_HangTonKho
  const ws3 = findSheet('3_HangTonKho', 'tonkho');
  if (ws3) {
    ws3.eachRow((row, rowNumber) => {
      if (rowNumber < 6) return;
      const sku = cellToString(row.getCell(2));
      const name = cellToString(row.getCell(3));
      const notes = cellToString(row.getCell(13));
      if (!sku && !name) return;
      if (skipSampleRows && isSampleNote(notes)) {
        result.skippedSampleCount++;
        return;
      }
      if (!sku || !name) {
        result.errors.push(`Sheet 3_HangTonKho dòng ${rowNumber}: Thiếu Mã hàng (SKU) hoặc Tên hàng hóa.`);
        return;
      }
      const costPrice = Math.max(0, cellToNumber(row.getCell(7)));
      const sellingPrice = Math.max(0, cellToNumber(row.getCell(8)));
      const openingQty = Math.max(0, Math.round(cellToNumber(row.getCell(9))));
      result.inventory.push({
        rowNumber,
        sku: sku.toUpperCase(),
        name,
        category: cellToString(row.getCell(4)),
        unit: cellToString(row.getCell(5)) || 'Cái',
        branchCode: cellToString(row.getCell(6)).toUpperCase(),
        costPrice,
        sellingPrice,
        openingQty,
        openingValue: costPrice * openingQty,
        partnerCode: cellToString(row.getCell(11)).toUpperCase(),
        stockDate: parseVnDate(row.getCell(12)),
        notes,
      });
    });
  }

  // 4. Sheet 4_KhoaHocDangDoDang
  const ws4 = findSheet('4_KhoaHocDangDoDang', 'dodang');
  if (ws4) {
    ws4.eachRow((row, rowNumber) => {
      if (rowNumber < 6) return;
      const studentCode = cellToString(row.getCell(2));
      const courseName = cellToString(row.getCell(6));
      const notes = cellToString(row.getCell(16));
      if (!studentCode && !courseName) return;
      if (skipSampleRows && isSampleNote(notes)) {
        result.skippedSampleCount++;
        return;
      }
      if (!studentCode || !courseName) {
        result.errors.push(`Sheet 4_KhoaHocDangDoDang dòng ${rowNumber}: Thiếu Mã học viên hoặc Tên khóa học.`);
        return;
      }
      const totalSessions = Math.max(1, Math.round(cellToNumber(row.getCell(10)) || 24));
      const attendedSessions = Math.max(0, Math.min(totalSessions, Math.round(cellToNumber(row.getCell(11)))));
      const makeupPendingSessions = Math.max(0, Math.round(cellToNumber(row.getCell(12))));
      const entryScoreStr = cellToString(row.getCell(14));
      const midtermScoreStr = cellToString(row.getCell(15));
      const entryScore = entryScoreStr !== '' ? cellToNumber(row.getCell(14)) : null;
      const midtermScore = midtermScoreStr !== '' ? cellToNumber(row.getCell(15)) : null;
      const startDate = parseVnDate(row.getCell(9)) || new Date();

      result.enrollments.push({
        rowNumber,
        studentCode: studentCode.toUpperCase(),
        branchCode: cellToString(row.getCell(5)).toUpperCase(),
        courseName,
        className: cellToString(row.getCell(7)),
        teacherName: cellToString(row.getCell(8)),
        startDate,
        startDateText: cellToString(row.getCell(9)),
        totalSessions,
        attendedSessions,
        makeupPendingSessions,
        remainingSessions: Math.max(0, totalSessions - attendedSessions),
        entryScore,
        midtermScore,
        notes,
      });
    });
  }

  // 5. Sheet 5_SoDuQuy_CongNo
  const ws5 = findSheet('5_SoDuQuy_CongNo', 'soduquy');
  if (ws5) {
    ws5.eachRow((row, rowNumber) => {
      if (rowNumber < 6) return;
      const code = cellToString(row.getCell(2));
      const title = cellToString(row.getCell(5));
      const notes = cellToString(row.getCell(11));
      if (!code && !title) return;
      if (skipSampleRows && isSampleNote(notes)) {
        result.skippedSampleCount++;
        return;
      }
      const amount = Math.max(0, cellToNumber(row.getCell(6)));
      if (!code || !title || amount <= 0) {
        result.errors.push(`Sheet 5_SoDuQuy_CongNo dòng ${rowNumber}: Thiếu Mã khoản mục, Tên quỹ/đối tượng hoặc Số tiền phải > 0.`);
        return;
      }
      const balanceType = cellToString(row.getCell(4)) || 'Tiền mặt tại quỹ';
      const methodLabel = cellToString(row.getCell(7)) || 'Tiền mặt (CASH)';
      const isBank =
        methodLabel.toUpperCase().includes('BANK') ||
        methodLabel.toLowerCase().includes('chuyển khoản') ||
        balanceType.toLowerCase().includes('ngân hàng');
      const isCashOrBank =
        balanceType.toLowerCase().includes('tiền mặt') ||
        balanceType.toLowerCase().includes('ngân hàng') ||
        methodLabel.toUpperCase().includes('CASH') ||
        methodLabel.toUpperCase().includes('BANK');

      result.funds.push({
        rowNumber,
        code: code.toUpperCase(),
        branchCode: cellToString(row.getCell(3)).toUpperCase(),
        balanceType,
        title,
        amount,
        paymentMethodLabel: methodLabel,
        paymentMethod: isBank ? PaymentMethod.BANK_TRANSFER : PaymentMethod.CASH,
        bankAccountInfo: cellToString(row.getCell(8)),
        transactionDate: parseVnDate(row.getCell(9)) || new Date(),
        transactionDateText: cellToString(row.getCell(9)),
        approvedBy: cellToString(row.getCell(10)),
        notes,
        isCashOrBank,
      });
    });
  }

  if (!ws1 && !ws2 && !ws3 && !ws4 && !ws5) {
    result.errors.push(
      'File Excel không đúng cấu trúc mẫu EMS (không tìm thấy các sheet 1_MaDoiTac, 2_MaKhachHang, 3_HangTonKho, 4_KhoaHocDangDoDang, 5_SoDuQuy_CongNo).'
    );
  }

  return result;
}

// ============================================================================
// 1. DOWNLOAD EXCEL TEMPLATE
// ============================================================================
openingImportRouter.get('/template', requireAuth, async (_req: Request, res: Response) => {
  try {
    const candidates = [
      path.join(__dirname, '../../../templates/MAU_NHAP_SO_LIEU_DAU_KY_EMS.xlsx'),
      path.join(process.cwd(), 'templates/MAU_NHAP_SO_LIEU_DAU_KY_EMS.xlsx'),
      path.join(process.cwd(), '../MAU_NHAP_SO_LIEU_DAU_KY_EMS.xlsx'),
    ];
    const filePath = candidates.find((p) => fs.existsSync(p));
    if (!filePath) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy file Excel mẫu trên máy chủ.' });
    }
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="MAU_NHAP_SO_LIEU_DAU_KY_EMS.xlsx"'
    );
    return res.sendFile(path.resolve(filePath));
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

// ============================================================================
// 2. LIST & DELETE PARTNERS (MÃ ĐỐI TÁC)
// ============================================================================
openingImportRouter.get('/partners', requireAuth, async (req: Request, res: Response) => {
  try {
    const branchId = req.query.branchId ? String(req.query.branchId) : undefined;
    const partners = await prisma.partner.findMany({
      where: branchId ? { branchId } : undefined,
      include: { branch: { select: { id: true, code: true, name: true } } },
      orderBy: [{ createdAt: 'desc' }],
    });
    return res.json({ success: true, data: partners });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

openingImportRouter.delete(
  '/partners/:id',
  requireRoles('ADMIN', 'ACCOUNTANT'),
  async (req: Request, res: Response) => {
    try {
      await prisma.partner.delete({ where: { id: String(req.params.id) } });
      return res.json({ success: true, message: 'Đã xóa đối tác.' });
    } catch (err: any) {
      return res.status(500).json({ success: false, message: err.message });
    }
  }
);

// ============================================================================
// 3. PREVIEW EXCEL FILE (DRY-RUN VALIDATION — KHÔNG GHI DATABASE)
// ============================================================================
openingImportRouter.post(
  '/preview',
  requireRoles('ADMIN', 'ACCOUNTANT', 'ACADEMIC_AFFAIRS'),
  uploadExcel.single('file'),
  async (req: Request, res: Response) => {
    try {
      if (!req.file) {
        return res.status(400).json({ success: false, message: 'Vui lòng chọn file Excel (.xlsx) để kiểm tra.' });
      }
      const skipSampleRows = String(req.body.skipSampleRows ?? 'true') !== 'false';
      const parsed = await parseOpeningExcel(req.file.buffer, skipSampleRows);

      // Validate branch codes against DB
      const branches = await prisma.branch.findMany({ select: { id: true, code: true, name: true } });
      const branchCodes = new Set(branches.map((b) => b.code.toUpperCase()));
      const defaultBranchCode = branches[0]?.code || 'CN01';

      const unknownBranches = new Set<string>();
      const checkBranch = (bc: string) => {
        if (bc && !branchCodes.has(bc)) unknownBranches.add(bc);
      };
      parsed.partners.forEach((p) => checkBranch(p.branchCode));
      parsed.customers.forEach((c) => checkBranch(c.branchCode));
      parsed.inventory.forEach((i) => checkBranch(i.branchCode));
      parsed.enrollments.forEach((e) => checkBranch(e.branchCode));
      parsed.funds.forEach((f) => checkBranch(f.branchCode));

      if (unknownBranches.size > 0) {
        parsed.warnings.push(
          `Mã chi nhánh [${Array.from(unknownBranches).join(', ')}] chưa có trong hệ thống — khi Import sẽ tự động gán về chi nhánh mặc định (${defaultBranchCode}).`
        );
      }

      if (parsed.skippedSampleCount > 0) {
        parsed.warnings.push(
          `Đã tự động bỏ qua ${parsed.skippedSampleCount} dòng dữ liệu mẫu (có ghi chú bắt đầu bằng "Mẫu -"). Nếu muốn nạp cả dòng mẫu để thử nghiệm, hãy bỏ tích ô "Bỏ qua dòng mẫu".`
        );
      }

      const totalInventoryValue = parsed.inventory.reduce((s, x) => s + x.openingValue, 0);
      const totalFundCash = parsed.funds
        .filter((f) => f.isCashOrBank && f.paymentMethod === PaymentMethod.CASH)
        .reduce((s, x) => s + x.amount, 0);
      const totalFundBank = parsed.funds
        .filter((f) => f.isCashOrBank && f.paymentMethod === PaymentMethod.BANK_TRANSFER)
        .reduce((s, x) => s + x.amount, 0);

      return res.json({
        success: true,
        data: {
          fileName: req.file.originalname,
          skipSampleRows,
          summary: {
            partners: parsed.partners.length,
            customers: parsed.customers.length,
            students: parsed.customers.filter((c) => !c.isLead).length,
            leads: parsed.customers.filter((c) => c.isLead).length,
            inventory: parsed.inventory.length,
            totalInventoryQty: parsed.inventory.reduce((s, x) => s + x.openingQty, 0),
            totalInventoryValue,
            enrollments: parsed.enrollments.length,
            funds: parsed.funds.length,
            totalFundCash,
            totalFundBank,
            skippedSampleCount: parsed.skippedSampleCount,
          },
          preview: {
            partners: parsed.partners.slice(0, 20),
            customers: parsed.customers.slice(0, 20),
            inventory: parsed.inventory.slice(0, 20),
            enrollments: parsed.enrollments.slice(0, 20),
            funds: parsed.funds.slice(0, 20),
          },
          warnings: parsed.warnings,
          errors: parsed.errors,
        },
      });
    } catch (err: any) {
      return res.status(400).json({ success: false, message: err.message || 'Không thể đọc file Excel.' });
    }
  }
);

// ============================================================================
// 4. COMMIT IMPORT EXCEL INTO POSTGRESQL
// ============================================================================
openingImportRouter.post(
  '/commit',
  requireRoles('ADMIN', 'ACCOUNTANT', 'ACADEMIC_AFFAIRS'),
  uploadExcel.single('file'),
  async (req: Request, res: Response) => {
    try {
      if (!req.file) {
        return res.status(400).json({ success: false, message: 'Vui lòng chọn file Excel (.xlsx) để Import.' });
      }
      const skipSampleRows = String(req.body.skipSampleRows ?? 'true') !== 'false';
      const defaultBranchIdInput = req.body.defaultBranchId ? String(req.body.defaultBranchId) : undefined;
      const selectedSheetsRaw = req.body.sheets ? String(req.body.sheets) : 'partners,customers,inventory,enrollments,funds';
      const selectedSheets = new Set(
        selectedSheetsRaw
          .split(',')
          .map((s) => s.trim().toLowerCase())
          .filter(Boolean)
      );

      const parsed = await parseOpeningExcel(req.file.buffer, skipSampleRows);
      if (parsed.errors.length > 0) {
        return res.status(400).json({
          success: false,
          message: `File có ${parsed.errors.length} lỗi dữ liệu cần sửa trước khi Import.`,
          errors: parsed.errors,
        });
      }

      const branches = await prisma.branch.findMany();
      if (branches.length === 0) {
        return res.status(400).json({ success: false, message: 'Hệ thống chưa có Chi nhánh nào. Vui lòng tạo ít nhất 1 Chi nhánh trước.' });
      }
      const branchByCode = new Map(branches.map((b) => [b.code.toUpperCase(), b]));
      const fallbackBranch =
        (defaultBranchIdInput && branches.find((b) => b.id === defaultBranchIdInput)) || branches[0];

      const resolveBranchId = (code: string) => branchByCode.get((code || '').toUpperCase())?.id || fallbackBranch.id;

      const stats = {
        partners: { created: 0, updated: 0 },
        students: { created: 0, updated: 0 },
        leads: { created: 0, skipped: 0 },
        inventory: { productsUpserted: 0, stockUpdated: 0 },
        enrollments: { created: 0, skipped: 0, coursesAutoCreated: 0 },
        funds: { created: 0, skipped: 0 },
      };
      const notesLog: string[] = [];

      // 1. IMPORT PARTNERS
      if (selectedSheets.has('partners')) {
        for (const p of parsed.partners) {
          const branchId = resolveBranchId(p.branchCode);
          const existing = await prisma.partner.findUnique({ where: { code: p.code } });
          if (existing) {
            await prisma.partner.update({
              where: { code: p.code },
              data: {
                name: p.name,
                group: p.group,
                branchId,
                contactPerson: p.contactPerson || null,
                phone: p.phone || null,
                email: p.email || null,
                taxCode: p.taxCode || null,
                address: p.address || null,
                bankAccount: p.bankAccount || null,
                openingPayable: p.openingPayable,
                status: p.status,
                notes: p.notes || null,
              },
            });
            stats.partners.updated++;
          } else {
            await prisma.partner.create({
              data: {
                code: p.code,
                name: p.name,
                group: p.group,
                branchId,
                contactPerson: p.contactPerson || null,
                phone: p.phone || null,
                email: p.email || null,
                taxCode: p.taxCode || null,
                address: p.address || null,
                bankAccount: p.bankAccount || null,
                openingPayable: p.openingPayable,
                status: p.status,
                notes: p.notes || null,
              },
            });
            stats.partners.created++;
          }
        }
      }

      // 2. IMPORT CUSTOMERS (STUDENTS & LEADS)
      if (selectedSheets.has('customers')) {
        for (const c of parsed.customers) {
          const branchId = resolveBranchId(c.branchCode);
          if (c.isLead) {
            const existingLead = await prisma.lead.findFirst({
              where: { branchId, parentPhone: c.parentPhone, studentName: c.fullName },
            });
            if (existingLead) {
              stats.leads.skipped++;
            } else {
              await prisma.lead.create({
                data: {
                  branchId,
                  parentName: c.parentName,
                  parentPhone: c.parentPhone,
                  studentName: c.fullName,
                  studentDob: c.dob,
                  leadSource: c.partnerCode ? `Đối tác: ${c.partnerCode}` : 'Import Excel đầu kỳ',
                  status: LeadStatus.NEW,
                  notes: c.notes || `Mã KH: ${c.code}`,
                },
              });
              stats.leads.created++;
            }
          } else {
            const existingStudent = await prisma.student.findUnique({ where: { studentCode: c.code } });
            if (existingStudent) {
              await prisma.student.update({
                where: { studentCode: c.code },
                data: {
                  branchId,
                  fullName: c.fullName,
                  dob: c.dob,
                  gender: c.gender,
                  parentName: c.parentName,
                  parentPhone: c.parentPhone,
                  zaloUid: c.zaloOrEmail || null,
                  partnerCode: c.partnerCode || null,
                  openingDebt: c.openingDebt,
                  notes: c.notes || null,
                  status: c.status,
                },
              });
              stats.students.updated++;
            } else {
              await prisma.student.create({
                data: {
                  studentCode: c.code,
                  branchId,
                  fullName: c.fullName,
                  dob: c.dob,
                  gender: c.gender,
                  parentName: c.parentName,
                  parentPhone: c.parentPhone,
                  zaloUid: c.zaloOrEmail || null,
                  partnerCode: c.partnerCode || null,
                  openingDebt: c.openingDebt,
                  notes: c.notes || null,
                  status: c.status,
                },
              });
              stats.students.created++;
            }
          }
        }
      }

      // 3. IMPORT INVENTORY (PRODUCTS & OPENING STOCK)
      if (selectedSheets.has('inventory')) {
        for (const item of parsed.inventory) {
          const branchId = resolveBranchId(item.branchCode);
          const product = await prisma.product.upsert({
            where: { sku: item.sku },
            update: {
              name: item.name,
              unit: item.unit,
              costPrice: item.costPrice,
              sellingPrice: item.sellingPrice,
              status: 'ACTIVE',
            },
            create: {
              sku: item.sku,
              name: item.name,
              unit: item.unit,
              costPrice: item.costPrice,
              sellingPrice: item.sellingPrice,
              status: 'ACTIVE',
            },
          });
          stats.inventory.productsUpserted++;

          const currentStock = await prisma.branchStock.findUnique({
            where: { branchId_productId: { branchId, productId: product.id } },
          });
          const oldQty = currentStock ? currentStock.quantity : 0;
          const delta = item.openingQty - oldQty;

          await prisma.branchStock.upsert({
            where: { branchId_productId: { branchId, productId: product.id } },
            update: { quantity: item.openingQty },
            create: { branchId, productId: product.id, quantity: item.openingQty },
          });

          if (delta !== 0 || !currentStock) {
            await prisma.inventoryLog.create({
              data: {
                branchId,
                productId: product.id,
                changeQty: delta,
                actionType: 'OPENING_STOCK',
                referenceId: `EXCEL_${new Date().toISOString().slice(0, 10)}`,
              },
            });
          }
          stats.inventory.stockUpdated++;
        }
      }

      // 4. IMPORT IN-PROGRESS ENROLLMENTS
      if (selectedSheets.has('enrollments')) {
        const allCourses = await prisma.course.findMany();
        const allClasses = await prisma.class.findMany();
        const allTeachers = await prisma.user.findMany({ where: { status: 'ACTIVE' } });
        const fallbackTeacher = allTeachers.find((u) => u.role === 'TEACHER') || allTeachers[0];

        for (const enr of parsed.enrollments) {
          const branchId = resolveBranchId(enr.branchCode);
          const student = await prisma.student.findUnique({ where: { studentCode: enr.studentCode } });
          if (!student) {
            notesLog.push(`Bỏ qua khóa đang dở dang dòng ${enr.rowNumber}: Không tìm thấy học viên mã "${enr.studentCode}" (hãy đảm bảo đã nhập ở Sheet 2_MaKhachHang).`);
            stats.enrollments.skipped++;
            continue;
          }

          let course = allCourses.find(
            (c) =>
              c.name.trim().toLowerCase() === enr.courseName.trim().toLowerCase() ||
              c.courseCode.trim().toUpperCase() === enr.courseName.trim().toUpperCase()
          );

          if (!course) {
            const generatedCode = `KH-${Date.now().toString().slice(-5)}-${Math.floor(Math.random() * 90 + 10)}`;
            course = await prisma.course.create({
              data: {
                courseCode: generatedCode,
                name: enr.courseName,
                subjectType: enr.courseName.toLowerCase().includes('kỹ năng') ? 'KY_NANG_SONG' : 'TOAN_TRI_TUE',
                levelOrder: 1,
                totalSessions: enr.totalSessions,
                standardMonths: 3,
                maxMonths: 4,
                tuitionFee: 0,
                status: 'ACTIVE',
              },
            });
            allCourses.push(course);
            stats.enrollments.coursesAutoCreated++;
          }

          // Skip duplicate ACTIVE enrollment for same student + course
          const dup = await prisma.enrollment.findFirst({
            where: { studentId: student.id, courseId: course.id, status: EnrollmentStatus.ACTIVE },
          });
          if (dup) {
            stats.enrollments.skipped++;
            continue;
          }

          const matchedClass = enr.className
            ? allClasses.find(
                (cl) =>
                  cl.branchId === branchId &&
                  cl.classCode.trim().toLowerCase() === enr.className.trim().toLowerCase()
              )
            : undefined;

          const matchedTeacher = enr.teacherName
            ? allTeachers.find((u) => u.fullName.trim().toLowerCase().includes(enr.teacherName.trim().toLowerCase()))
            : undefined;

          const startDate = enr.startDate || new Date();
          const createdEnrollment = await prisma.enrollment.create({
            data: {
              studentId: student.id,
              courseId: course.id,
              currentClassId: matchedClass?.id || null,
              assignedTeacherId: matchedTeacher?.id || null,
              totalSessions: enr.totalSessions,
              attendedSessions: enr.attendedSessions,
              makeupPendingSessions: enr.makeupPendingSessions,
              remainingSessions: enr.remainingSessions,
              activationDate: startDate,
              standardDeadlineDate: addMonths(startDate, course.standardMonths || 3),
              maxExpiredDate: addMonths(startDate, course.maxMonths || 4),
              status: EnrollmentStatus.ACTIVE,
            },
          });

          const graderId = matchedTeacher?.id || fallbackTeacher?.id || req.user?.userId;
          if (graderId && enr.entryScore !== null) {
            await prisma.studentAssessment.create({
              data: {
                enrollmentId: createdEnrollment.id,
                studentId: student.id,
                teacherId: graderId,
                testType: AssessmentType.ENTRY_TEST,
                sessionNumber: 1,
                testDate: startDate,
                score: enr.entryScore,
                evaluationDetails: enr.notes || 'Import điểm đầu vào từ Excel đầu kỳ',
                isPassed: enr.entryScore >= 5,
                attachmentUrls: [],
              },
            });
          }
          if (graderId && enr.midtermScore !== null) {
            await prisma.studentAssessment.create({
              data: {
                enrollmentId: createdEnrollment.id,
                studentId: student.id,
                teacherId: graderId,
                testType: AssessmentType.MIDTERM_TEST,
                sessionNumber: 12,
                testDate: new Date(),
                score: enr.midtermScore,
                evaluationDetails: enr.notes || 'Import điểm giữa kỳ từ Excel đầu kỳ',
                isPassed: enr.midtermScore >= 5,
                attachmentUrls: [],
              },
            });
          }

          stats.enrollments.created++;
        }
      }

      // 5. IMPORT OPENING FUND BALANCES (SỔ QUỸ ĐẦU KỲ)
      if (selectedSheets.has('funds')) {
        for (const f of parsed.funds) {
          if (!f.isCashOrBank) {
            notesLog.push(`Khoản mục "${f.code}" (${f.balanceType}) là công nợ theo dõi riêng — không cộng vào số dư Tiền mặt/Ngân hàng Sổ Quỹ.`);
            stats.funds.skipped++;
            continue;
          }
          const exists = await prisma.fundTransaction.findUnique({ where: { code: f.code } });
          if (exists) {
            stats.funds.skipped++;
            continue;
          }
          const branchId = resolveBranchId(f.branchCode);
          await prisma.fundTransaction.create({
            data: {
              code: f.code,
              type: FundTransactionType.RECEIPT,
              category: FundCategory.THU_KHAC,
              amount: f.amount,
              paymentMethod: f.paymentMethod,
              branchId,
              recipientName: f.title,
              transactionDate: f.transactionDate || new Date(),
              bankAccountInfo: f.bankAccountInfo || null,
              referenceRef: 'SO_DU_DAU_KY_EXCEL',
              description: `[Số dư đầu kỳ - ${f.balanceType}] ${f.title}${f.notes ? ` • ${f.notes}` : ''}`,
              createdById: req.user?.userId || null,
              approvedBy: f.approvedBy || req.user?.email || 'Admin',
              status: 'COMPLETED',
            },
          });
          stats.funds.created++;
        }
      }

      await recordAuditLog({
        userId: req.user?.userId,
        action: 'IMPORT_OPENING_EXCEL',
        entity: 'SYSTEM',
        entityId: req.file.originalname,
        newData: { stats, fileName: req.file.originalname },
      });

      return res.json({
        success: true,
        message: 'Import số liệu đầu kỳ từ Excel thành công!',
        data: {
          stats,
          notes: notesLog,
        },
      });
    } catch (err: any) {
      console.error('Excel Import Error:', err);
      return res.status(500).json({ success: false, message: err.message || 'Lỗi khi Import dữ liệu từ Excel.' });
    }
  }
);
