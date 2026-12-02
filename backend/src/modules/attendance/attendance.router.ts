import { Router, Request, Response } from 'express';
import { prisma } from '../../lib/prisma';
import { AttendanceStatus, AttendanceType } from '@prisma/client';
import { eventBus, DomainEvent } from '../../events/event-bus';
import { requireAuth, requireRoles } from '../../middlewares/auth.middleware';

export const attendanceRouter = Router();
attendanceRouter.use(requireAuth, requireRoles('ADMIN', 'ACADEMIC_AFFAIRS', 'TEACHER'));

// Haversine Formula: Calculate distance between two GPS coordinates in meters
function calculateGpsDistanceMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371e3; // Earth radius in meters
  const phi1 = (lat1 * Math.PI) / 180;
  const phi2 = (lat2 * Math.PI) / 180;
  const deltaPhi = ((lat2 - lat1) * Math.PI) / 180;
  const deltaLambda = ((lon2 - lon1) * Math.PI) / 180;

  const a =
    Math.sin(deltaPhi / 2) * Math.sin(deltaPhi / 2) +
    Math.cos(phi1) * Math.cos(phi2) * Math.sin(deltaLambda / 2) * Math.sin(deltaLambda / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

  return Math.round(R * c);
}

// 1. Get Teacher's Sessions for Day/Week (Mobile Screen 1)
attendanceRouter.get('/sessions', async (req: Request, res: Response) => {
  try {
    const { teacherId, date, classId } = req.query;
    const where: any = {};

    if (teacherId) {
      where.teacherId = String(teacherId);
    } else if (req.user?.role === 'TEACHER') {
      where.teacherId = req.user.userId;
    }

    if (classId && classId !== 'all') {
      where.classId = String(classId);
    }

    if (date) {
      const targetDate = new Date(String(date));
      if (!isNaN(targetDate.getTime())) {
        targetDate.setHours(0, 0, 0, 0);
        const nextDate = new Date(targetDate);
        nextDate.setDate(nextDate.getDate() + 1);
        where.sessionDate = { gte: targetDate, lt: nextDate };
      }
    }

    const sessions = await prisma.classSession.findMany({
      where,
      include: {
        class: {
          include: {
            branch: true,
            course: true,
            enrollments: {
              where: { status: 'ACTIVE' },
              include: { student: true },
            },
          },
        },
        attendances: { include: { student: true } },
      },
      orderBy: [{ sessionDate: 'asc' }, { sessionNumber: 'asc' }],
    });

    return res.json({ success: true, data: sessions });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// 2. Check-in GPS (Mobile Screen 1 - Header Check-in)
attendanceRouter.post('/sessions/:id/checkin-gps', async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const { lat, lng } = req.body;

    const session = await prisma.classSession.findUnique({
      where: { id },
      include: {
        class: { include: { branch: true } },
      },
    });

    if (!session) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy ca học' });
    }

    const branch = session.class.branch;
    const distanceMeters = calculateGpsDistanceMeters(
      Number(lat),
      Number(lng),
      Number(branch.gpsLatitude),
      Number(branch.gpsLongitude)
    );

    const isGpsValid = distanceMeters <= branch.gpsRadiusMeters;

    const updated = await prisma.classSession.update({
      where: { id },
      data: {
        checkinTime: new Date(),
        checkinLat: Number(lat),
        checkinLng: Number(lng),
        isGpsValid,
      },
    });

    eventBus.publish(DomainEvent.SESSION_CHECKIN_GPS, {
      sessionId: id,
      teacherId: session.teacherId,
      distanceMeters,
      isGpsValid,
    });

    return res.json({
      success: true,
      data: updated,
      distanceMeters,
      allowedRadius: branch.gpsRadiusMeters,
      isGpsValid,
      message: isGpsValid
        ? `Định vị GPS hợp lệ (Khoảng cách: ${distanceMeters}m / Bán kính cho phép: ${branch.gpsRadiusMeters}m). Đã mở khoá danh sách điểm danh!`
        : `Bạn đang ở cách cơ sở ${distanceMeters}m (Vượt quá bán kính cho phép ${branch.gpsRadiusMeters}m). Vui lòng check-in tại cơ sở đào tạo!`,
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// 3. Submit Attendance & Assessments (Mobile Screen 1 - Action Bar)
attendanceRouter.post('/sessions/:id/submit-attendance', async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const { records, assessmentData } = req.body;
    // records: Array of { studentId, enrollmentId, status, attendanceType, teacherComment }
    // assessmentData: Optional { testType, score, evaluationDetails, isPassed } for special sessions (1, 12, 24)

    const session = await prisma.classSession.findUnique({
      where: { id },
      include: { class: true },
    });

    if (!session) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy ca học' });
    }

    if (!session.isGpsValid) {
      return res.status(403).json({
        success: false,
        message: 'Chưa Check-in GPS hợp lệ. Toàn bộ danh sách điểm danh bị khoá theo quy định.',
      });
    }

    // Process attendance records inside transaction (idempotent: compute exact delta if editing existing attendance!)
    await prisma.$transaction(async (tx) => {
      for (const rec of records) {
        const prevAtt = await tx.attendance.findUnique({
          where: {
            classSessionId_studentId: {
              classSessionId: id,
              studentId: rec.studentId,
            },
          },
        });
        const prevStatus = prevAtt?.status || null;
        const newStatus = rec.status as AttendanceStatus;

        await tx.attendance.upsert({
          where: {
            classSessionId_studentId: {
              classSessionId: id,
              studentId: rec.studentId,
            },
          },
          update: {
            status: newStatus,
            attendanceType: (rec.attendanceType as AttendanceType) || AttendanceType.REGULAR,
            teacherComment: rec.teacherComment,
            zaloZnsSent: true,
          },
          create: {
            classSessionId: id,
            studentId: rec.studentId,
            enrollmentId: rec.enrollmentId,
            status: newStatus,
            attendanceType: (rec.attendanceType as AttendanceType) || AttendanceType.REGULAR,
            teacherComment: rec.teacherComment,
            zaloZnsSent: true,
          },
        });

        // Update enrollment session counts ONLY by exact net delta (prevStatus -> newStatus)
        const enrollment = await tx.enrollment.findUnique({ where: { id: rec.enrollmentId } });
        if (enrollment && prevStatus !== newStatus) {
          let attendedDelta = 0;
          let remainingDelta = 0;
          let makeupDelta = 0;

          // Reverse previous status effect
          if (prevStatus === AttendanceStatus.PRESENT) {
            attendedDelta -= 1;
            remainingDelta += 1;
          } else if (prevStatus === AttendanceStatus.ABSENT_UNEXCUSED) {
            remainingDelta += 1;
          } else if (prevStatus === AttendanceStatus.ABSENT_EXCUSED) {
            makeupDelta -= 1;
          }

          // Apply new status effect
          if (newStatus === AttendanceStatus.PRESENT) {
            attendedDelta += 1;
            remainingDelta -= 1;
          } else if (newStatus === AttendanceStatus.ABSENT_UNEXCUSED) {
            remainingDelta -= 1;
          } else if (newStatus === AttendanceStatus.ABSENT_EXCUSED) {
            makeupDelta += 1;
          }

          if (attendedDelta !== 0 || remainingDelta !== 0 || makeupDelta !== 0) {
            await tx.enrollment.update({
              where: { id: rec.enrollmentId },
              data: {
                attendedSessions: Math.max(0, enrollment.attendedSessions + attendedDelta),
                remainingSessions: Math.max(0, enrollment.remainingSessions + remainingDelta),
                makeupPendingSessions: Math.max(0, enrollment.makeupPendingSessions + makeupDelta),
              },
            });
          }
        }

        // Check if there is an assessment submission for this student (Session 1, 12, or 24)
        if (assessmentData && assessmentData[rec.studentId]) {
          const ass = assessmentData[rec.studentId];
          await tx.studentAssessment.upsert({
            where: {
              enrollmentId_testType: {
                enrollmentId: rec.enrollmentId,
                testType: ass.testType,
              },
            },
            update: {
              score: Number(ass.score),
              evaluationDetails: ass.evaluationDetails,
              isPassed: Boolean(ass.isPassed),
              sessionNumber: session.sessionNumber,
            },
            create: {
              enrollmentId: rec.enrollmentId,
              studentId: rec.studentId,
              teacherId: session.teacherId,
              testType: ass.testType,
              sessionNumber: session.sessionNumber,
              score: Number(ass.score),
              evaluationDetails: ass.evaluationDetails,
              isPassed: Boolean(ass.isPassed),
            },
          });

          // If Final Test at session 24 is PASSED:
          if (ass.testType === 'FINAL_TEST') {
            const completionDate = new Date();
            const stdDeadline = enrollment?.standardDeadlineDate ? new Date(enrollment.standardDeadlineDate) : null;
            const isOnTime = stdDeadline ? completionDate <= stdDeadline : false;

            await tx.enrollment.update({
              where: { id: rec.enrollmentId },
              data: {
                isQualifiedForNextLevel: Boolean(ass.isPassed),
                isOnTimeLevelUp: isOnTime && Boolean(ass.isPassed),
                completionDate: Boolean(ass.isPassed) ? completionDate : null,
                status: Boolean(ass.isPassed) ? 'COMPLETED' : 'ACTIVE',
              },
            });
          }
        }

        // Simulate Zalo ZNS log
        await tx.znsLog.create({
          data: {
            phone: rec.parentPhone || '0900000000',
            templateId: 'ZNS_ATTENDANCE_NOTIFY',
            params: {
              studentName: rec.studentName || 'Học viên',
              sessionNumber: session.sessionNumber,
              status: rec.status,
              teacherComment: rec.teacherComment || 'Bé học tập chăm chỉ và tập trung.',
            },
            status: 'SENT',
          },
        });
      }

      await tx.classSession.update({
        where: { id },
        data: { sessionStatus: 'COMPLETED' },
      });
    });

    eventBus.publish(DomainEvent.ATTENDANCE_COMPLETED, {
      classSessionId: id,
      teacherId: session.teacherId,
      attendances: records,
    });

    return res.json({
      success: true,
      message: 'Hoàn tất điểm danh & Đã gửi tin nhắn Zalo ZNS thông báo đến Phụ huynh thành công!',
    });
  } catch (error: any) {
    console.error('Submit attendance error:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
});
