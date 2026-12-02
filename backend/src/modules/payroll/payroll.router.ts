import { Router, Request, Response } from 'express';
import { prisma } from '../../lib/prisma';
import { PayrollStatus, ContractType, AllowanceType, EnrollmentStatus, PaymentMethod } from '@prisma/client';
import { requireAuth, requireRoles } from '../../middlewares/auth.middleware';
import { recordAuditLog } from '../../lib/audit';

export const payrollRouter = Router();
payrollRouter.use(requireAuth);

// 1. Get Payroll List for a Month/Year (Wireframe 3 - Nửa Trên)
payrollRouter.get('/', async (req: Request, res: Response) => {
  try {
    const { month = 10, year = 2026, branchId } = req.query;

    const payrolls = await prisma.payroll.findMany({
      where: {
        month: Number(month),
        year: Number(year),
        user: branchId ? { branchId: String(branchId) } : undefined,
      },
      include: {
        user: {
          select: {
            id: true,
            fullName: true,
            email: true,
            phone: true,
            role: true,
            contractType: true,
            baseSalary: true,
            standardMonthlyHours: true,
            hourlyTeachingRate: true,
            branch: { select: { id: true, name: true } },
          },
        },
        items: true,
        fundTransactions: {
          select: {
            id: true,
            code: true,
            type: true,
            category: true,
            amount: true,
            paymentMethod: true,
            transactionDate: true,
            approvedBy: true,
          },
        },
      },
      orderBy: { netSalary: 'desc' },
    });

    return res.json({ success: true, data: payrolls });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// 2. Calculate / Generate Payroll for all teachers in month (Wireframe 3 Calculation Engine)
payrollRouter.post('/calculate', requireRoles('ADMIN', 'ACCOUNTANT'), async (req: Request, res: Response) => {
  try {
    const { month = 10, year = 2026 } = req.body;

    const m = Number(month);
    const y = Number(year);

    // Get all system configs in PAYROLL category + bonus configs
    const payrollConfigs = await prisma.systemConfig.findMany({
      where: {
        OR: [
          { category: 'PAYROLL' },
          { key: { in: ['NEW_STUDENT_BONUS', 'ON_TIME_LEVELUP_BONUS', 'QUAN_LY_BE'] } },
        ],
      },
    });

    const newStudentConfig = payrollConfigs.find((c) => c.key === 'NEW_STUDENT_BONUS');
    const levelUpConfig = payrollConfigs.find((c) => c.key === 'ON_TIME_LEVELUP_BONUS');

    const newStudentBonusUnit = newStudentConfig ? Number(newStudentConfig.value) : 200000;
    const levelUpBonusUnit = levelUpConfig ? Number(levelUpConfig.value) : 300000;

    // Fetch all active staff across roles (ADMIN, TEACHER, ACADEMIC_AFFAIRS, ACCOUNTANT, SALE)
    const staffMembers = await prisma.user.findMany({
      where: { status: 'ACTIVE' },
      include: { branch: true },
    });

    const results = [];

    for (const staff of staffMembers) {
      // Guard: Never overwrite APPROVED or PAID payrolls (preserve finalized accounting!)
      const existingPayroll = await prisma.payroll.findUnique({
        where: { userId_month_year: { userId: staff.id, month: m, year: y } },
        include: { items: true, user: true },
      });
      if (existingPayroll && (existingPayroll.status === PayrollStatus.PAID || existingPayroll.status === PayrollStatus.APPROVED)) {
        results.push(existingPayroll);
        continue;
      }

      // Preserve any manually added items from an existing DRAFT payroll
      const existingManualItems = (existingPayroll?.items || []).filter(
        (it) =>
          !it.allowanceConfigId &&
          it.title !== 'Tạm ứng lương đã nhận trong tháng' &&
          !it.note?.startsWith('Tự động') &&
          it.note !== 'Phụ cấp cố định hàng tháng'
      );

      let totalTeachingHours = 0;
      let totalAdminHours = 0;
      let workingSalary = 0;
      let newStudentCount = 0;
      let newStudentBonusAmount = 0;
      let onTimeLevelupCount = 0;
      let onTimeLevelupBonusAmount = 0;

      // 1. Calculate Hours & Base Working Salary
      if (staff.role === 'TEACHER') {
        // Teaching hours with GPS validation
        const sessions = await prisma.classSession.findMany({
          where: {
            teacherId: staff.id,
            isGpsValid: true,
            sessionStatus: 'COMPLETED',
            sessionDate: {
              gte: new Date(y, m - 1, 1),
              lt: new Date(y, m, 1),
            },
          },
        });
        totalTeachingHours = sessions.reduce((acc, s) => acc + Number(s.durationHours), 0);

        // Admin hours
        const timesheets = await prisma.adminTimesheet.findMany({
          where: {
            userId: staff.id,
            workDate: {
              gte: new Date(y, m - 1, 1),
              lt: new Date(y, m, 1),
            },
          },
        });
        totalAdminHours = timesheets.reduce((acc, t) => acc + Number(t.hoursWorked), 0);

        if (staff.contractType === ContractType.FULLTIME) {
          const stdHours = Number(staff.standardMonthlyHours) || 160;
          const totalActualHours = totalTeachingHours + totalAdminHours;
          workingSalary = totalActualHours > 0
            ? Math.round((Number(staff.baseSalary) / stdHours) * totalActualHours)
            : Number(staff.baseSalary);
        } else {
          // PARTTIME
          workingSalary = Math.round(totalTeachingHours * Number(staff.hourlyTeachingRate));
        }

        // Teacher KPI 2: On-time Level up count
        const onTimeEnrollments = await prisma.enrollment.findMany({
          where: {
            assignedTeacherId: staff.id,
            isOnTimeLevelUp: true,
            completionDate: {
              gte: new Date(y, m - 1, 1),
              lt: new Date(y, m, 1),
            },
          },
        });
        onTimeLevelupCount = onTimeEnrollments.length;
        onTimeLevelupBonusAmount = onTimeLevelupCount * levelUpBonusUnit;

      } else {
        // Non-TEACHER roles (ADMIN, ACADEMIC_AFFAIRS, ACCOUNTANT, SALE)
        const timesheets = await prisma.adminTimesheet.findMany({
          where: {
            userId: staff.id,
            workDate: {
              gte: new Date(y, m - 1, 1),
              lt: new Date(y, m, 1),
            },
          },
        });
        const recordedHours = timesheets.reduce((acc, t) => acc + Number(t.hoursWorked), 0);
        const stdHours = Number(staff.standardMonthlyHours) || 160;

        if (staff.contractType === ContractType.FULLTIME) {
          totalAdminHours = recordedHours > 0 ? recordedHours : stdHours;
          workingSalary = recordedHours > 0
            ? Math.round((Number(staff.baseSalary) / stdHours) * recordedHours)
            : Number(staff.baseSalary);
        } else {
          totalAdminHours = recordedHours;
          const hourlyRate = Number(staff.hourlyTeachingRate) || Math.round(Number(staff.baseSalary) / stdHours);
          workingSalary = Math.round(recordedHours * hourlyRate);
        }
      }

      // 1.c Tính thưởng học viên mới (NEW_STUDENT_BONUS):
      // Thưởng trực tiếp cho người dùng đăng nhập tạo thành công phiếu thu / đơn hàng đăng ký khoá học và hoàn tất thanh toán
      const paidOrders = await prisma.order.findMany({
        where: {
          OR: [
            { createdById: staff.id },
            { cashierName: staff.fullName },
            { installments: { some: { confirmedBy: staff.id } } },
            { installments: { some: { confirmedBy: staff.fullName } } },
          ],
          createdAt: {
            gte: new Date(y, m - 1, 1),
            lt: new Date(y, m, 1),
          },
          items: {
            some: {
              itemType: { in: ['COURSE', 'COMBO'] },
            },
          },
          paidAmount: { gt: 0 },
        },
        select: { studentId: true },
      });

      const uniqueStudentsFromOrders = new Set(paidOrders.map((o) => o.studentId).filter(Boolean));
      newStudentCount = uniqueStudentsFromOrders.size;

      // Fallback cho dữ liệu cũ (nếu chưa có đơn qua POS gắn người tạo)
      if (newStudentCount === 0) {
        if (staff.role === 'TEACHER') {
          const newEnrollments = await prisma.enrollment.findMany({
            where: {
              assignedTeacherId: staff.id,
              createdAt: {
                gte: new Date(y, m - 1, 1),
                lt: new Date(y, m, 1),
              },
            },
            select: { studentId: true },
          });
          newStudentCount = new Set(newEnrollments.map((e) => e.studentId)).size;
        } else if (staff.role === 'SALE') {
          const convertedLeads = await prisma.lead.count({
            where: {
              assignedUserId: staff.id,
              status: 'CONVERTED',
              createdAt: {
                gte: new Date(y, m - 1, 1),
                lt: new Date(y, m, 1),
              },
            },
          });
          newStudentCount = convertedLeads;
        }
      }

      newStudentBonusAmount = newStudentCount * newStudentBonusUnit;

      // 2. Calculate Allowances (Fixed Allowance + Dynamic SystemConfig Allowances)
      let totalAllowances = 0;
      const allowanceItems: any[] = [];

      // a. Fixed allowance from AllowanceConfig table if FULLTIME
      if (staff.contractType === ContractType.FULLTIME) {
        const fixedAllowance = await prisma.allowanceConfig.findFirst({
          where: { allowanceType: AllowanceType.FIXED_MONTHLY, isActive: true },
        });
        if (fixedAllowance) {
          totalAllowances += Number(fixedAllowance.defaultAmount);
          allowanceItems.push({
            allowanceConfigId: fixedAllowance.id,
            title: fixedAllowance.name,
            amount: fixedAllowance.defaultAmount,
            isDeduction: false,
            note: 'Phụ cấp cố định hàng tháng',
          });
        }
      }

      // b. Tự Động Áp Dụng Phụ Cấp Từ SystemConfig (VD: PHUCAP_QUANLY, PHUCAP_GIAOVU, QUAN_LY_BE...)
      for (const cfg of payrollConfigs) {
        const keyUpper = cfg.key.toUpperCase();
        const cfgValue = Number(cfg.value) || 0;
        if (cfgValue <= 0) continue;

        // 1. Phụ cấp quản lý học viên / bé theo quy mô sĩ số thực tế (QUAN_LY_BE):
        // Mỗi bé đang học tại lớp giáo viên đó phụ trách sẽ được cộng thêm tiền phụ cấp (ví dụ: 4.000 đ/bé)
        if (
          staff.role === 'TEACHER' &&
          (keyUpper === 'QUAN_LY_BE' || keyUpper.includes('QUANLY_BE') || keyUpper.includes('QUAN_LY_BE') || keyUpper.includes('CARE_BE'))
        ) {
          const activeEnrollments = await prisma.enrollment.findMany({
            where: {
              status: EnrollmentStatus.ACTIVE,
              OR: [
                { assignedTeacherId: staff.id },
                { currentClass: { mainTeacherId: staff.id } },
                {
                  attendances: {
                    some: {
                      classSession: {
                        teacherId: staff.id,
                        sessionDate: {
                          gte: new Date(y, m - 1, 1),
                          lt: new Date(y, m, 1),
                        },
                      },
                    },
                  },
                },
              ],
            },
            select: { studentId: true },
          });

          const uniqueActiveStudentCount = new Set(activeEnrollments.map((e) => e.studentId)).size;
          const calculatedAllowance = uniqueActiveStudentCount * cfgValue;

          if (calculatedAllowance > 0) {
            totalAllowances += calculatedAllowance;
            allowanceItems.push({
              allowanceConfigId: null,
              title: `${cfg.description || 'Phụ cấp quản lý bé'} (${uniqueActiveStudentCount} bé × ${cfgValue.toLocaleString('vi-VN')} đ)`,
              amount: calculatedAllowance,
              isDeduction: false,
              note: `Tự động: ${uniqueActiveStudentCount} bé đang học × ${cfgValue.toLocaleString('vi-VN')} đ/bé`,
            });
          }
          continue;
        }

        // 2. Các loại phụ cấp chức vụ / chức danh cố định
        if (
          keyUpper.startsWith('PHUCAP_') ||
          keyUpper.startsWith('ALLOWANCE_') ||
          keyUpper.includes('PHUCAP') ||
          keyUpper.includes('TRO_CAP')
        ) {
          const amount = cfgValue;

          let isApplicable = false;

          // 1. Quản lý / Ban Giám Đốc (ADMIN)
          if (
            staff.role === 'ADMIN' &&
            (keyUpper.includes('QUANLY') || keyUpper.includes('ADMIN') || keyUpper.includes('GIAMDOC') || keyUpper.includes('LEADER'))
          ) {
            isApplicable = true;
          }
          // 2. Giáo vụ (ACADEMIC_AFFAIRS)
          else if (
            staff.role === 'ACADEMIC_AFFAIRS' &&
            (keyUpper.includes('GIAOVU') || keyUpper.includes('ACADEMIC') || keyUpper.includes('DAOTAO'))
          ) {
            isApplicable = true;
          }
          // 3. Kế toán (ACCOUNTANT)
          else if (
            staff.role === 'ACCOUNTANT' &&
            (keyUpper.includes('KETOAN') || keyUpper.includes('THUNGAN') || keyUpper.includes('ACCOUNTANT'))
          ) {
            isApplicable = true;
          }
          // 4. Tuyển sinh / Sales (SALE)
          else if (
            staff.role === 'SALE' &&
            (keyUpper.includes('SALE') || keyUpper.includes('TUVAN') || keyUpper.includes('TUYENSINH'))
          ) {
            isApplicable = true;
          }
          // 5. Giáo viên (TEACHER)
          else if (
            staff.role === 'TEACHER' &&
            (keyUpper.includes('GIAOVIEN') || keyUpper.includes('TEACHER'))
          ) {
            isApplicable = true;
          }
          // 6. Phụ cấp chung cho nhân sự Fulltime (Ăn trưa, xăng xe, điện thoại, chuyên cần)
          else if (
            staff.contractType === ContractType.FULLTIME &&
            (keyUpper.includes('AN_TRUA') || keyUpper.includes('XANG_XE') || keyUpper.includes('DIEN_THOAI') || keyUpper.includes('CHUYEN_CAN') || keyUpper.includes('CHUNG'))
          ) {
            isApplicable = true;
          }

          if (isApplicable) {
            totalAllowances += amount;
            allowanceItems.push({
              allowanceConfigId: null,
              title: cfg.description || cfg.key,
              amount: amount,
              isDeduction: false,
              note: `Tự động trích xuất từ tham số hệ thống: ${cfg.key}`,
            });
          }
        }
      }

      let totalDeductions = 0;

      // Automatically inspect salary advances (Tạm ứng lương) for this staff in target month/year
      const advances = await prisma.fundTransaction.findMany({
        where: {
          userId: staff.id,
          category: 'TAM_UNG_LUONG',
          targetMonth: m,
          targetYear: y,
          status: 'COMPLETED',
        },
      });

      const totalAdvanceDeduction = advances.reduce((sum, a) => sum + Number(a.amount), 0);
      if (totalAdvanceDeduction > 0) {
        totalDeductions += totalAdvanceDeduction;
        allowanceItems.push({
          allowanceConfigId: null,
          title: 'Tạm ứng lương đã nhận trong tháng',
          amount: totalAdvanceDeduction,
          isDeduction: true,
          note: `Đã chi tạm ứng qua ${advances.map((a) => `${a.paymentMethod === 'CASH' ? 'Tiền mặt' : 'Chuyển khoản'} (${Number(a.amount).toLocaleString('vi-VN')} đ)`).join('; ')}`,
        });
      }

      // Re-attach preserved manual items for DRAFT payroll
      for (const manual of existingManualItems) {
        const amt = Number(manual.amount);
        if (manual.isDeduction) totalDeductions += amt;
        else totalAllowances += amt;
        allowanceItems.push({
          allowanceConfigId: null,
          title: manual.title,
          amount: amt,
          isDeduction: manual.isDeduction,
          note: manual.note,
        });
      }

      const netSalary = Math.max(0, workingSalary + newStudentBonusAmount + onTimeLevelupBonusAmount + totalAllowances - totalDeductions);

      // Upsert payroll
      const payroll = await prisma.payroll.upsert({
        where: { userId_month_year: { userId: staff.id, month: m, year: y } },
        update: {
          contractTypeSnapshot: staff.contractType,
          totalTeachingHours,
          totalAdminHours,
          workingSalaryAmount: workingSalary,
          newStudentCount,
          newStudentBonusAmount,
          onTimeLevelupCount,
          onTimeLevelupBonusAmount,
          totalOptionalAllowances: totalAllowances,
          totalDeductions,
          netSalary,
        },
        create: {
          userId: staff.id,
          month: m,
          year: y,
          contractTypeSnapshot: staff.contractType,
          totalTeachingHours,
          totalAdminHours,
          workingSalaryAmount: workingSalary,
          newStudentCount,
          newStudentBonusAmount,
          onTimeLevelupCount,
          onTimeLevelupBonusAmount,
          totalOptionalAllowances: totalAllowances,
          totalDeductions,
          netSalary,
          status: PayrollStatus.DRAFT,
        },
      });

      // Synchronize payroll items (delete old items and insert fresh ones)
      await prisma.payrollItem.deleteMany({ where: { payrollId: payroll.id } });
      if (allowanceItems.length > 0) {
        await prisma.payrollItem.createMany({
          data: allowanceItems.map((item) => ({
            payrollId: payroll.id,
            allowanceConfigId: item.allowanceConfigId || null,
            title: item.title,
            amount: item.amount,
            isDeduction: item.isDeduction,
            note: item.note,
          })),
        });
      }

      const fullPayroll = await prisma.payroll.findUnique({
        where: { id: payroll.id },
        include: { items: true, user: true },
      });

      results.push(fullPayroll);
    }

    return res.json({
      success: true,
      data: results,
      message: `Đã tính toán bảng lương tháng ${m}/${y} cho ${results.length} nhân sự (Quản lý, Giáo viên, Nhân viên hành chính)!`,
    });
  } catch (error: any) {
    console.error('Calculate payroll error:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
});

// 3. Add Custom Allowance / Deduction Item to Payroll (Wireframe 3 - Nút Thêm Phụ Cấp)
payrollRouter.post('/:id/items', requireRoles('ADMIN', 'ACCOUNTANT'), async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const { title, amount, isDeduction = false, note } = req.body;

    const existingP = await prisma.payroll.findUnique({ where: { id } });
    if (!existingP) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy bảng lương' });
    }
    if (existingP.status === PayrollStatus.PAID) {
      return res.status(400).json({ success: false, message: 'Không thể chỉnh sửa bảng lương đã chi trả!' });
    }

    const item = await prisma.payrollItem.create({
      data: {
        payrollId: id,
        title,
        amount: Number(amount),
        isDeduction: Boolean(isDeduction),
        note,
      },
    });

    // Recompute total allowances and net salary
    const allItems = await prisma.payrollItem.findMany({ where: { payrollId: id } });
    const totalAllowances = allItems.filter((i) => !i.isDeduction).reduce((acc, i) => acc + Number(i.amount), 0);
    const totalDeductions = allItems.filter((i) => i.isDeduction).reduce((acc, i) => acc + Number(i.amount), 0);

    const payroll = await prisma.payroll.findUnique({ where: { id } });
    if (payroll) {
      const netSalary =
        Number(payroll.workingSalaryAmount) +
        Number(payroll.newStudentBonusAmount) +
        Number(payroll.onTimeLevelupBonusAmount) +
        totalAllowances -
        totalDeductions;

      await prisma.payroll.update({
        where: { id },
        data: {
          totalOptionalAllowances: totalAllowances,
          totalDeductions,
          netSalary,
        },
      });
    }

    return res.json({ success: true, data: item });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// 4. Approve & Send Payslip to Teacher App (Wireframe 3 - Duyệt & Gửi Phiếu Lương)
payrollRouter.patch('/:id/approve', requireRoles('ADMIN', 'ACCOUNTANT'), async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const payroll = await prisma.payroll.update({
      where: { id },
      data: { status: PayrollStatus.APPROVED },
      include: { user: true },
    });

    await recordAuditLog({
      req,
      action: 'APPROVE_PAYROLL',
      entity: 'Payroll',
      entityId: id,
      newData: { status: 'APPROVED', staffName: payroll.user.fullName, netSalary: Number(payroll.netSalary) },
    });

    return res.json({
      success: true,
      data: payroll,
      message: `Đã phê duyệt và phát hành phiếu lương thành công cho Giáo viên ${payroll.user.fullName}!`,
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// 5. Disburse Payroll & Automatically Create Payment Voucher in Fund Book (Duyệt Chi Lương & Tự Động Làm Phiếu Chi)
payrollRouter.post('/:id/disburse', requireRoles('ADMIN', 'ACCOUNTANT'), async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const { paymentMethod = 'CASH', bankAccountInfo, cashierName, note } = req.body;

    const payroll = await prisma.payroll.findUnique({
      where: { id },
      include: { user: { include: { branch: true } } },
    });

    if (!payroll) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy bảng lương' });
    }

    if (payroll.status === PayrollStatus.PAID) {
      return res.status(400).json({ success: false, message: 'Bảng lương này đã được chi trả trước đó' });
    }

    const netAmount = Number(payroll.netSalary);
    const datePrefix = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const randomSuffix = Math.floor(1000 + Math.random() * 9000);
    const voucherCode = `PC-LUONG-${datePrefix}-${randomSuffix}`;
    const effectiveCashier = cashierName || 'Kế toán trưởng';

    const result = await prisma.$transaction(async (tx) => {
      // 1. Create Payment Voucher in Fund Book
      const fundVoucher = await tx.fundTransaction.create({
        data: {
          code: voucherCode,
          type: 'PAYMENT',
          category: 'CHI_LUONG',
          amount: netAmount,
          paymentMethod: paymentMethod as PaymentMethod,
          branchId: payroll.user.branchId,
          recipientName: payroll.user.fullName,
          recipientPhone: payroll.user.phone,
          userId: payroll.user.id,
          payrollId: payroll.id,
          targetMonth: payroll.month,
          targetYear: payroll.year,
          transactionDate: new Date(),
          bankAccountInfo: paymentMethod === 'BANK_TRANSFER' ? bankAccountInfo || null : null,
          description:
            note ||
            `Chi trả lương tháng ${payroll.month}/${payroll.year} cho ${payroll.user.fullName} (${paymentMethod === 'CASH' ? 'Tiền mặt tại quầy' : 'Chuyển khoản ngân hàng'})`,
          approvedBy: effectiveCashier,
          status: 'COMPLETED',
        },
      });

      // 2. Mark payroll as PAID
      const updatedPayroll = await tx.payroll.update({
        where: { id },
        data: {
          status: PayrollStatus.PAID,
          disbursedAt: new Date(),
          disbursedMethod: paymentMethod as PaymentMethod,
          disbursedBy: effectiveCashier,
        },
        include: {
          user: true,
          items: true,
          fundTransactions: true,
        },
      });

      return { payroll: updatedPayroll, voucher: fundVoucher };
    });

    return res.json({
      success: true,
      data: result,
      message: `Đã chi trả lương thành công cho ${payroll.user.fullName} (${netAmount.toLocaleString('vi-VN')} đ)! Hệ thống đã tự động xuất Phiếu Chi ${voucherCode} ghi vào Sổ Quỹ (${paymentMethod === 'CASH' ? 'Tiền mặt' : 'Tài khoản ngân hàng'}).`,
    });
  } catch (error: any) {
    console.error('Error disbursing payroll:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
});

// 6. Batch Disburse Payrolls for a Month (Chi trả hàng loạt nhiều nhân sự)
payrollRouter.post('/disburse-batch', requireRoles('ADMIN', 'ACCOUNTANT'), async (req: Request, res: Response) => {
  try {
    const { payrollIds, paymentMethod = 'BANK_TRANSFER', cashierName } = req.body;

    if (!Array.isArray(payrollIds) || payrollIds.length === 0) {
      return res.status(400).json({ success: false, message: 'Danh sách bảng lương không hợp lệ' });
    }

    const payrolls = await prisma.payroll.findMany({
      where: {
        id: { in: payrollIds },
        status: { not: PayrollStatus.PAID },
      },
      include: { user: true },
    });

    if (payrolls.length === 0) {
      return res.status(400).json({ success: false, message: 'Không có bảng lương nào hợp lệ để chi trả' });
    }

    const effectiveCashier = cashierName || 'Kế toán trưởng';
    const datePrefix = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    let successCount = 0;
    let totalDisbursed = 0;

    await prisma.$transaction(async (tx) => {
      for (const p of payrolls) {
        const netAmt = Number(p.netSalary);
        const randomSuffix = Math.floor(1000 + Math.random() * 9000);
        const voucherCode = `PC-LUONG-${datePrefix}-${randomSuffix}`;

        await tx.fundTransaction.create({
          data: {
            code: voucherCode,
            type: 'PAYMENT',
            category: 'CHI_LUONG',
            amount: netAmt,
            paymentMethod: paymentMethod as PaymentMethod,
            branchId: p.user.branchId,
            recipientName: p.user.fullName,
            recipientPhone: p.user.phone,
            userId: p.user.id,
            payrollId: p.id,
            targetMonth: p.month,
            targetYear: p.year,
            transactionDate: new Date(),
            description: `Chi trả lương tháng ${p.month}/${p.year} cho ${p.user.fullName} (${paymentMethod === 'CASH' ? 'Tiền mặt' : 'Chuyển khoản'})`,
            approvedBy: effectiveCashier,
            status: 'COMPLETED',
          },
        });

        await tx.payroll.update({
          where: { id: p.id },
          data: {
            status: PayrollStatus.PAID,
            disbursedAt: new Date(),
            disbursedMethod: paymentMethod as PaymentMethod,
            disbursedBy: effectiveCashier,
          },
        });

        successCount++;
        totalDisbursed += netAmt;
      }
    });

    return res.json({
      success: true,
      message: `Đã chi trả lương thành công cho ${successCount} nhân sự với tổng số tiền ${totalDisbursed.toLocaleString('vi-VN')} đ! Toàn bộ Phiếu Chi đã được tự động hạch toán vào Sổ Quỹ.`,
    });
  } catch (error: any) {
    console.error('Batch disburse error:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
});
