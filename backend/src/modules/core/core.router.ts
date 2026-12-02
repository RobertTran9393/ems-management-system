import { Router, Request, Response } from 'express';
import { prisma } from '../../lib/prisma';
import * as bcrypt from 'bcrypt';
import * as jwt from 'jsonwebtoken';
import { requireAuth, requireRoles } from '../../middlewares/auth.middleware';
import { recordAuditLog } from '../../lib/audit';

export const coreRouter = Router();

const JWT_SECRET = process.env.JWT_SECRET || 'ems_secret_key_2026';

// 1. Login
coreRouter.post('/auth/login', async (req: Request, res: Response) => {
  try {
    const { email, password } = req.body;
    const user = await prisma.user.findUnique({
      where: { email },
      include: { branch: true },
    });

    if (!user) {
      return res.status(401).json({ success: false, message: 'Email hoặc mật khẩu không chính xác' });
    }

    const isValid = await bcrypt.compare(password, user.passwordHash);
    if (!isValid) {
      return res.status(401).json({ success: false, message: 'Email hoặc mật khẩu không chính xác' });
    }

    const token = jwt.sign(
      { userId: user.id, role: user.role, branchId: user.branchId, email: user.email },
      JWT_SECRET,
      { expiresIn: '7d' }
    );

    return res.json({
      success: true,
      token,
      user: {
        id: user.id,
        role: user.role,
        fullName: user.fullName,
        email: user.email,
        phone: user.phone,
        contractType: user.contractType,
        branch: user.branch,
      },
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// 1.1 Change Own Password (Đổi mật khẩu cá nhân tự phục vụ)
coreRouter.post('/auth/change-password', requireAuth, async (req: Request, res: Response) => {
  try {
    const userId = req.user!.userId;
    const { currentPassword, newPassword } = req.body;
    if (!currentPassword || !newPassword || String(newPassword).length < 6) {
      return res.status(400).json({ success: false, message: 'Vui lòng nhập mật khẩu hiện tại và mật khẩu mới (tối thiểu 6 ký tự)' });
    }
    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) return res.status(404).json({ success: false, message: 'Không tìm thấy tài khoản' });

    const valid = await bcrypt.compare(String(currentPassword), user.passwordHash);
    if (!valid) {
      return res.status(400).json({ success: false, message: 'Mật khẩu hiện tại không chính xác' });
    }
    const passwordHash = await bcrypt.hash(String(newPassword), 10);
    await prisma.user.update({ where: { id: userId }, data: { passwordHash } });
    await recordAuditLog({ req, action: 'CHANGE_PASSWORD', entity: 'User', entityId: userId });
    return res.json({ success: true, message: 'Đổi mật khẩu thành công!' });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// 1.2 Get Audit Logs (Nhật ký thao tác hệ thống - Admin Only)
coreRouter.get('/audit-logs', requireAuth, requireRoles('ADMIN'), async (req: Request, res: Response) => {
  try {
    const logs = await prisma.auditLog.findMany({
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    return res.json({ success: true, data: logs });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// 2. Get Branches
coreRouter.get('/branches', requireAuth, async (req: Request, res: Response) => {
  try {
    const branches = await prisma.branch.findMany({
      where: { status: 'ACTIVE' },
      include: {
        _count: {
          select: { users: true, students: true, classes: true },
        },
      },
    });
    return res.json({ success: true, data: branches });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// 3. Get System Configs
coreRouter.get('/configs', requireAuth, async (req: Request, res: Response) => {
  try {
    const configs = await prisma.systemConfig.findMany();
    return res.json({ success: true, data: configs });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// 3.1 Batch Seed Default Configs (Nạp 5 cấu hình chuẩn)
coreRouter.post('/configs/seed-defaults', requireAuth, requireRoles('ADMIN'), async (req: Request, res: Response) => {
  try {
    const defaultConfigs = [
      { key: 'NEW_STUDENT_BONUS', value: '200000', category: 'PAYROLL', description: 'Định mức thưởng Học viên Mới cho Giáo viên/Sale' },
      { key: 'ON_TIME_LEVELUP_BONUS', value: '300000', category: 'PAYROLL', description: 'Định mức thưởng HV Lên khoá Đúng hạn 3 tháng' },
      { key: 'STANDARD_MONTHS', value: '3', category: 'ACADEMIC', description: 'Hạn chuẩn hoàn thành khoá học (tháng)' },
      { key: 'MAX_MONTHS', value: '4', category: 'ACADEMIC', description: 'Hạn tối đa hoàn thành khoá học (tháng)' },
      { key: 'MAX_RESERVATION_DAYS', value: '90', category: 'ACADEMIC', description: 'Thời gian bảo lưu tối đa (ngày)' },
    ];
    for (const c of defaultConfigs) {
      await prisma.systemConfig.upsert({
        where: { key: c.key },
        update: { value: c.value, category: c.category, description: c.description },
        create: c,
      });
    }
    const configs = await prisma.systemConfig.findMany();
    return res.json({ success: true, data: configs, message: 'Đã nạp 5 cấu hình chuẩn thành công' });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

const DEFAULT_MODULE_NAMES: Record<string, string> = {
  DASHBOARD: 'Dashboard Thống Kê',
  POS: 'Thu Ngân POS',
  RECEIPTS: 'Duyệt Chứng Từ',
  CASHBOOK: 'Sổ Quỹ Thu Chi',
  ACADEMIC: 'Giáo Vụ',
  PAYROLL: 'Bảng Lương',
  MOBILE: 'App Giáo Viên',
  CRM: 'Tuyển Sinh CRM',
  ADMIN: 'Quản Trị',
};

const DEFAULT_ROLE_PERMISSIONS: Record<string, string[]> = {
  ADMIN: ['DASHBOARD', 'ADMIN', 'POS', 'RECEIPTS', 'CASHBOOK', 'ACADEMIC', 'PAYROLL', 'MOBILE', 'CRM'],
  ACCOUNTANT: ['DASHBOARD', 'POS', 'RECEIPTS', 'CASHBOOK', 'PAYROLL'],
  ACADEMIC_AFFAIRS: ['DASHBOARD', 'ACADEMIC', 'CRM'],
  SALE: ['DASHBOARD', 'CRM', 'POS'],
  TEACHER: ['DASHBOARD', 'MOBILE'],
};

// 3.2 Get System Branding & Appearance (including Module Names)
coreRouter.get('/branding', async (req: Request, res: Response) => {
  try {
    const brandingKeys = [
      'SYSTEM_NAME',
      'SYSTEM_SLOGAN',
      'SYSTEM_LOGO_URL',
      'SYSTEM_LOGO_TEXT',
      'SYSTEM_PRIMARY_COLOR',
      'SYSTEM_ACCENT_COLOR',
      'SYSTEM_MODULE_NAMES',
    ];
    const configs = await prisma.systemConfig.findMany({
      where: { key: { in: brandingKeys } },
    });
    const result: any = {
      systemName: 'EMS SBR',
      systemSlogan: 'Toán Trí Tuệ & Kỹ Năng Sống • SRS v2.0',
      systemLogoUrl: '',
      systemLogoText: 'SBR',
      systemPrimaryColor: '#4f46e5',
      systemAccentColor: '#2563eb',
      moduleNames: { ...DEFAULT_MODULE_NAMES },
    };
    configs.forEach((c) => {
      if (c.key === 'SYSTEM_NAME') result.systemName = c.value;
      if (c.key === 'SYSTEM_SLOGAN') result.systemSlogan = c.value;
      if (c.key === 'SYSTEM_LOGO_URL') result.systemLogoUrl = c.value;
      if (c.key === 'SYSTEM_LOGO_TEXT') result.systemLogoText = c.value;
      if (c.key === 'SYSTEM_PRIMARY_COLOR') result.systemPrimaryColor = c.value;
      if (c.key === 'SYSTEM_ACCENT_COLOR') result.systemAccentColor = c.value;
      if (c.key === 'SYSTEM_MODULE_NAMES') {
        try {
          result.moduleNames = { ...DEFAULT_MODULE_NAMES, ...JSON.parse(c.value) };
        } catch (e) {}
      }
    });
    return res.json({ success: true, data: result });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// 3.3 Update System Branding & Appearance (including Module Names)
coreRouter.put('/branding', requireAuth, requireRoles('ADMIN'), async (req: Request, res: Response) => {
  try {
    const {
      systemName,
      systemSlogan,
      systemLogoUrl,
      systemLogoText,
      systemPrimaryColor,
      systemAccentColor,
      moduleNames,
    } = req.body;

    const items: { key: string; value: string; desc: string }[] = [
      { key: 'SYSTEM_NAME', value: systemName !== undefined ? String(systemName) : 'EMS SBR', desc: 'Tên hệ thống trung tâm' },
      { key: 'SYSTEM_SLOGAN', value: systemSlogan !== undefined ? String(systemSlogan) : '', desc: 'Khẩu hiệu hệ thống' },
      { key: 'SYSTEM_LOGO_URL', value: systemLogoUrl !== undefined ? String(systemLogoUrl) : '', desc: 'URL logo hình ảnh' },
      { key: 'SYSTEM_LOGO_TEXT', value: systemLogoText !== undefined ? String(systemLogoText) : 'SBR', desc: 'Chữ viết tắt hiển thị trên logo huy hiệu' },
      { key: 'SYSTEM_PRIMARY_COLOR', value: systemPrimaryColor !== undefined ? String(systemPrimaryColor) : '#4f46e5', desc: 'Màu sắc chủ đạo giao diện' },
      { key: 'SYSTEM_ACCENT_COLOR', value: systemAccentColor !== undefined ? String(systemAccentColor) : '#2563eb', desc: 'Màu phụ trợ giao diện' },
    ];

    if (moduleNames && typeof moduleNames === 'object') {
      items.push({
        key: 'SYSTEM_MODULE_NAMES',
        value: JSON.stringify(moduleNames),
        desc: 'Tùy biến tên các phân hệ module trên thanh điều hướng',
      });
    }

    for (const item of items) {
      await prisma.systemConfig.upsert({
        where: { key: item.key },
        update: { value: item.value, description: item.desc, category: 'BRANDING' },
        create: { key: item.key, value: item.value, description: item.desc, category: 'BRANDING' },
      });
    }

    return res.json({ success: true, message: 'Cập nhật giao diện & thương hiệu hệ thống thành công' });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// 3.4 Get System Permissions (Phân quyền vai trò & tài khoản)
coreRouter.get('/permissions', requireAuth, async (req: Request, res: Response) => {
  try {
    const configs = await prisma.systemConfig.findMany({
      where: { key: { in: ['SYSTEM_ROLE_PERMISSIONS', 'SYSTEM_USER_PERMISSIONS'] } },
    });

    let rolePermissions = { ...DEFAULT_ROLE_PERMISSIONS };
    let userPermissions: Record<string, string[]> = {};

    configs.forEach((c) => {
      if (c.key === 'SYSTEM_ROLE_PERMISSIONS') {
        try {
          rolePermissions = { ...DEFAULT_ROLE_PERMISSIONS, ...JSON.parse(c.value) };
        } catch (e) {}
      }
      if (c.key === 'SYSTEM_USER_PERMISSIONS') {
        try {
          userPermissions = JSON.parse(c.value);
        } catch (e) {}
      }
    });

    return res.json({ success: true, data: { rolePermissions, userPermissions, defaultModules: DEFAULT_MODULE_NAMES } });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// 3.5 Update Role Permissions Matrix (Cập nhật ma trận phân quyền vai trò)
coreRouter.put('/permissions/roles', requireAuth, requireRoles('ADMIN'), async (req: Request, res: Response) => {
  try {
    const { rolePermissions } = req.body;
    if (!rolePermissions || typeof rolePermissions !== 'object') {
      return res.status(400).json({ success: false, message: 'Dữ liệu phân quyền vai trò không hợp lệ' });
    }

    await prisma.systemConfig.upsert({
      where: { key: 'SYSTEM_ROLE_PERMISSIONS' },
      update: { value: JSON.stringify(rolePermissions), category: 'PERMISSIONS', description: 'Ma trận phân quyền theo vai trò' },
      create: { key: 'SYSTEM_ROLE_PERMISSIONS', value: JSON.stringify(rolePermissions), category: 'PERMISSIONS', description: 'Ma trận phân quyền theo vai trò' },
    });

    return res.json({ success: true, message: 'Cập nhật phân quyền theo vai trò thành công' });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// 3.6 Update User Specific Permissions (Cấp quyền chi tiết cho từng tài khoản)
coreRouter.put('/permissions/users/:userId', requireAuth, requireRoles('ADMIN'), async (req: Request, res: Response) => {
  try {
    const { userId } = req.params;
    const { modules } = req.body; // array of module keys or null to reset to role default

    const config = await prisma.systemConfig.findUnique({
      where: { key: 'SYSTEM_USER_PERMISSIONS' },
    });

    let userPermissions: Record<string, string[]> = {};
    if (config) {
      try {
        userPermissions = JSON.parse(config.value);
      } catch (e) {}
    }

    if (modules === null || modules === undefined) {
      delete userPermissions[userId];
    } else if (Array.isArray(modules)) {
      userPermissions[userId] = modules;
    }

    await prisma.systemConfig.upsert({
      where: { key: 'SYSTEM_USER_PERMISSIONS' },
      update: { value: JSON.stringify(userPermissions), category: 'PERMISSIONS', description: 'Cấp quyền tùy biến riêng cho tài khoản người dùng' },
      create: { key: 'SYSTEM_USER_PERMISSIONS', value: JSON.stringify(userPermissions), category: 'PERMISSIONS', description: 'Cấp quyền tùy biến riêng cho tài khoản người dùng' },
    });

    return res.json({ success: true, message: 'Cập nhật quyền tài khoản thành công', data: userPermissions[userId] });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// 4. Get Users / Teachers
coreRouter.get('/users', requireAuth, async (req: Request, res: Response) => {
  try {
    const { role } = req.query;
    const users = await prisma.user.findMany({
      where: role ? { role: role as any } : undefined,
      select: {
        id: true,
        fullName: true,
        role: true,
        email: true,
        phone: true,
        contractType: true,
        baseSalary: true,
        standardMonthlyHours: true,
        hourlyTeachingRate: true,
        branch: { select: { id: true, name: true } },
      },
    });
    return res.json({ success: true, data: users });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// 5. Create / Update User (Quản trị nhân sự)
coreRouter.post('/users', requireAuth, requireRoles('ADMIN'), async (req: Request, res: Response) => {
  try {
    const { branchId, role, fullName, email, phone, password, contractType, baseSalary, hourlyTeachingRate } = req.body;
    const passwordHash = await bcrypt.hash(password || '123456', 10);

    const user = await prisma.user.create({
      data: {
        branchId,
        role,
        fullName,
        email,
        phone,
        passwordHash,
        contractType: contractType || 'FULLTIME',
        baseSalary: baseSalary ? Math.max(0, Number(baseSalary)) : 0,
        hourlyTeachingRate: hourlyTeachingRate ? Math.max(0, Number(hourlyTeachingRate)) : 0,
      },
      select: {
        id: true,
        branchId: true,
        role: true,
        fullName: true,
        email: true,
        phone: true,
        contractType: true,
        baseSalary: true,
        standardMonthlyHours: true,
        hourlyTeachingRate: true,
        status: true,
        createdAt: true,
      },
    });

    return res.json({ success: true, data: user, message: 'Tạo tài khoản nhân viên thành công' });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// 5.1 Update User Details & Role (Điều chỉnh vai trò / cơ sở nhân sự)
coreRouter.put('/users/:id', requireAuth, requireRoles('ADMIN'), async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const { role, branchId, fullName, phone, status, contractType, baseSalary, hourlyTeachingRate } = req.body;

    const dataToUpdate: any = {};
    if (role !== undefined) dataToUpdate.role = role;
    if (branchId !== undefined) dataToUpdate.branchId = branchId;
    if (fullName !== undefined) dataToUpdate.fullName = fullName;
    if (phone !== undefined) dataToUpdate.phone = phone;
    if (status !== undefined) dataToUpdate.status = status;
    if (contractType !== undefined) dataToUpdate.contractType = contractType;
    if (baseSalary !== undefined) dataToUpdate.baseSalary = Math.max(0, Number(baseSalary));
    if (hourlyTeachingRate !== undefined) dataToUpdate.hourlyTeachingRate = Math.max(0, Number(hourlyTeachingRate));

    const updatedUser = await prisma.user.update({
      where: { id },
      data: dataToUpdate,
      select: {
        id: true,
        branchId: true,
        role: true,
        fullName: true,
        email: true,
        phone: true,
        contractType: true,
        baseSalary: true,
        standardMonthlyHours: true,
        hourlyTeachingRate: true,
        status: true,
        branch: { select: { id: true, name: true } },
      },
    });

    return res.json({ success: true, data: updatedUser, message: 'Cập nhật thông tin và vai trò nhân sự thành công' });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// 5.2 Reset Password for User (Đặt lại mật khẩu cho tài khoản)
coreRouter.post('/users/:id/reset-password', requireAuth, requireRoles('ADMIN'), async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const { newPassword } = req.body;
    const targetPassword = newPassword && String(newPassword).trim() !== '' ? String(newPassword).trim() : '123456';
    const passwordHash = await bcrypt.hash(targetPassword, 10);

    const user = await prisma.user.update({
      where: { id },
      data: { passwordHash },
      select: { id: true, fullName: true, email: true },
    });

    return res.json({
      success: true,
      message: `Đã đặt lại mật khẩu cho tài khoản ${user.fullName} (${user.email}) thành công! Mật khẩu mới là: ${targetPassword}`,
      data: { id: user.id, newPassword: targetPassword },
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// 6. Create Branch (Quản trị cơ sở)
coreRouter.post('/branches', requireAuth, requireRoles('ADMIN'), async (req: Request, res: Response) => {
  try {
    const { code, name, address, gpsLatitude, gpsLongitude, gpsRadiusMeters } = req.body;
    const branch = await prisma.branch.create({
      data: {
        code,
        name,
        address,
        gpsLatitude: Number(gpsLatitude || 21.033333),
        gpsLongitude: Number(gpsLongitude || 105.799999),
        gpsRadiusMeters: Number(gpsRadiusMeters || 200),
      },
    });
    return res.json({ success: true, data: branch, message: 'Thêm cơ sở thành công' });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// 7. Update System Config (Cấu hình tham số hệ thống)
coreRouter.put('/configs/:key', requireAuth, requireRoles('ADMIN'), async (req: Request, res: Response) => {
  try {
    const { key } = req.params;
    const { value, description, category } = req.body;
    const updateData: any = { value, description };
    if (category !== undefined) {
      updateData.category = category;
    }
    const createData: any = { 
      key, 
      value, 
      description, 
      category: category || 'GENERAL' 
    };
    const config = await prisma.systemConfig.upsert({
      where: { key },
      update: updateData,
      create: createData,
    });
    return res.json({ success: true, data: config, message: 'Cập nhật cấu hình hệ thống thành công' });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// 8. Delete System Config
coreRouter.delete('/configs/:key', requireAuth, requireRoles('ADMIN'), async (req: Request, res: Response) => {
  try {
    const { key } = req.params;
    await prisma.systemConfig.delete({
      where: { key },
    });
    return res.json({ success: true, message: `Đã xoá tham số ${key}` });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// 8. System Dashboard Overview (Thống kê quản trị tổng quan)
coreRouter.get('/stats', requireAuth, async (req: Request, res: Response) => {
  try {
    const [userCount, studentCount, orderCount, classCount] = await Promise.all([
      prisma.user.count(),
      prisma.student.count(),
      prisma.order.count(),
      prisma.class.count(),
    ]);

    return res.json({
      success: true,
      data: {
        totalUsers: userCount,
        totalStudents: studentCount,
        totalOrders: orderCount,
        totalClasses: classCount,
        systemStatus: 'ONLINE_SECURE',
      },
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});
