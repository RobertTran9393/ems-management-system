import React, { useState, useEffect, useRef } from 'react';
import { API_BASE_URL, getAuthHeaders } from '../config/api';
import {
  FileSpreadsheet,
  Upload,
  Download,
  CheckCircle2,
  AlertTriangle,
  AlertCircle,
  Loader2,
  Users,
  Boxes,
  BookOpen,
  Wallet,
  Handshake,
  RefreshCw,
  Trash2,
  Search,
  Eye,
} from 'lucide-react';

interface BranchItem {
  id: string;
  code: string;
  name: string;
}

interface ExcelOpeningImportPanelProps {
  branches: BranchItem[];
  onImportSuccess?: () => void;
}

type PreviewTab = 'partners' | 'customers' | 'inventory' | 'enrollments' | 'funds';

const formatVnd = (n: number) => `${Math.round(Number(n || 0)).toLocaleString('vi-VN')} đ`;

export function ExcelOpeningImportPanel({ branches, onImportSuccess }: ExcelOpeningImportPanelProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [defaultBranchId, setDefaultBranchId] = useState<string>(branches[0]?.id || '');
  const [skipSampleRows, setSkipSampleRows] = useState<boolean>(true);
  const [selectedSheets, setSelectedSheets] = useState<Record<PreviewTab, boolean>>({
    partners: true,
    customers: true,
    inventory: true,
    enrollments: true,
    funds: true,
  });

  const [previewLoading, setPreviewLoading] = useState(false);
  const [commitLoading, setCommitLoading] = useState(false);
  const [downloadingTemplate, setDownloadingTemplate] = useState(false);

  const [previewData, setPreviewData] = useState<any | null>(null);
  const [activePreviewTab, setActivePreviewTab] = useState<PreviewTab>('inventory');
  const [commitResult, setCommitResult] = useState<any | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Partners list stored in DB
  const [partners, setPartners] = useState<any[]>([]);
  const [loadingPartners, setLoadingPartners] = useState(false);
  const [partnerSearch, setPartnerSearch] = useState('');

  useEffect(() => {
    if (!defaultBranchId && branches.length > 0) {
      setDefaultBranchId(branches[0].id);
    }
  }, [branches, defaultBranchId]);

  const fetchPartners = async () => {
    try {
      setLoadingPartners(true);
      const res = await fetch(`${API_BASE_URL}/api/core/opening-import/partners`, {
        headers: getAuthHeaders(),
      });
      const json = await res.json();
      if (json.success) setPartners(json.data || []);
    } catch {
      // ignore
    } finally {
      setLoadingPartners(false);
    }
  };

  useEffect(() => {
    fetchPartners();
  }, []);

  const handleDownloadTemplate = async () => {
    try {
      setDownloadingTemplate(true);
      setErrorMsg(null);
      const res = await fetch(`${API_BASE_URL}/api/core/opening-import/template`, {
        headers: getAuthHeaders(),
      });
      if (!res.ok) {
        const errJson = await res.json().catch(() => null);
        throw new Error(errJson?.message || 'Không thể tải file mẫu Excel.');
      }
      const blob = await res.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'MAU_NHAP_SO_LIEU_DAU_KY_EMS.xlsx';
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
    } catch (err: any) {
      setErrorMsg(err.message || 'Lỗi tải file mẫu Excel');
    } finally {
      setDownloadingTemplate(false);
    }
  };

  const runPreview = async (file: File, skipSamples: boolean) => {
    try {
      setPreviewLoading(true);
      setErrorMsg(null);
      setCommitResult(null);

      const form = new FormData();
      form.append('file', file);
      form.append('skipSampleRows', String(skipSamples));

      const res = await fetch(`${API_BASE_URL}/api/core/opening-import/preview`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: form,
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.message || 'Không đọc được file Excel.');
      }
      setPreviewData(json.data);

      // Auto-select first tab that has rows
      const s = json.data.summary;
      if (s.partners > 0) setActivePreviewTab('partners');
      else if (s.customers > 0) setActivePreviewTab('customers');
      else if (s.inventory > 0) setActivePreviewTab('inventory');
      else if (s.enrollments > 0) setActivePreviewTab('enrollments');
      else if (s.funds > 0) setActivePreviewTab('funds');
    } catch (err: any) {
      setPreviewData(null);
      setErrorMsg(err.message || 'Lỗi kiểm tra file Excel');
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setSelectedFile(file);
    runPreview(file, skipSampleRows);
  };

  const handleToggleSkipSample = (checked: boolean) => {
    setSkipSampleRows(checked);
    if (selectedFile) {
      runPreview(selectedFile, checked);
    }
  };

  const handleCommitImport = async () => {
    if (!selectedFile) return;
    const activeSheets = (Object.keys(selectedSheets) as PreviewTab[]).filter((k) => selectedSheets[k]);
    if (activeSheets.length === 0) {
      setErrorMsg('Vui lòng chọn ít nhất 1 sheet để Import.');
      return;
    }

    try {
      setCommitLoading(true);
      setErrorMsg(null);
      const form = new FormData();
      form.append('file', selectedFile);
      form.append('skipSampleRows', String(skipSampleRows));
      if (defaultBranchId) form.append('defaultBranchId', defaultBranchId);
      form.append('sheets', activeSheets.join(','));

      const res = await fetch(`${API_BASE_URL}/api/core/opening-import/commit`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: form,
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.message || 'Import thất bại.');
      }

      setCommitResult(json.data);
      fetchPartners();
      onImportSuccess?.();
    } catch (err: any) {
      setErrorMsg(err.message || 'Lỗi khi nạp dữ liệu vào hệ thống.');
    } finally {
      setCommitLoading(false);
    }
  };

  const handleDeletePartner = async (id: string, name: string) => {
    if (!window.confirm(`Xác nhận xóa đối tác "${name}"?`)) return;
    try {
      const res = await fetch(`${API_BASE_URL}/api/core/opening-import/partners/${id}`, {
        method: 'DELETE',
        headers: getAuthHeaders(),
      });
      if (res.ok) fetchPartners();
    } catch {
      // ignore
    }
  };

  const filteredPartners = partners.filter((p) => {
    if (!partnerSearch.trim()) return true;
    const q = partnerSearch.toLowerCase();
    return (
      String(p.code || '').toLowerCase().includes(q) ||
      String(p.name || '').toLowerCase().includes(q) ||
      String(p.group || '').toLowerCase().includes(q) ||
      String(p.phone || '').toLowerCase().includes(q)
    );
  });

  const hasErrors = (previewData?.errors?.length || 0) > 0;
  const totalSelectedRows = previewData
    ? (selectedSheets.partners ? previewData.summary.partners : 0) +
      (selectedSheets.customers ? previewData.summary.customers : 0) +
      (selectedSheets.inventory ? previewData.summary.inventory : 0) +
      (selectedSheets.enrollments ? previewData.summary.enrollments : 0) +
      (selectedSheets.funds ? previewData.summary.funds : 0)
    : 0;

  return (
    <div className="space-y-6">
      {/* Top Banner + Upload Controls */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="bg-gradient-to-r from-emerald-600 to-teal-600 px-6 py-5 text-white flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="p-2.5 bg-white/15 rounded-xl backdrop-blur-xs">
              <FileSpreadsheet className="w-6 h-6" />
            </div>
            <div>
              <h2 className="text-lg font-bold">Nhập Số Liệu Đầu Kỳ & Danh Mục Từ File Excel</h2>
              <p className="text-xs text-emerald-50 mt-0.5">
                Hỗ trợ nạp đồng loạt: Mã Đối tác • Mã Khách hàng / Học viên • Hàng tồn kho đầu kỳ • Khóa học đang dở dang • Số dư Quỹ đầu kỳ
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleDownloadTemplate}
            disabled={downloadingTemplate}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-white text-emerald-700 hover:bg-emerald-50 font-bold text-xs shadow-sm transition cursor-pointer disabled:opacity-60"
          >
            {downloadingTemplate ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
            <span>Tải File Excel Mẫu Chuẩn (.xlsx)</span>
          </button>
        </div>

        <div className="p-6 space-y-5">
          {/* Options Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wide">
                1. Cấu hình chi nhánh & bộ lọc
              </label>
              <div>
                <span className="block text-xs text-slate-600 mb-1">
                  Chi nhánh mặc định (dùng nếu file để trống cột Mã chi nhánh):
                </span>
                <select
                  value={defaultBranchId}
                  onChange={(e) => setDefaultBranchId(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
                >
                  {branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.code} — {b.name}
                    </option>
                  ))}
                </select>
              </div>
              <label className="flex items-start gap-2 text-xs text-slate-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={skipSampleRows}
                  onChange={(e) => handleToggleSkipSample(e.target.checked)}
                  className="mt-0.5 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                />
                <span>
                  Tự động bỏ qua các dòng ví dụ mẫu (Ghi chú bắt đầu bằng <b>"Mẫu -"</b>)
                </span>
              </label>
            </div>

            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
              <span className="block text-xs font-bold text-slate-700 uppercase tracking-wide">
                2. Chọn các phân hệ muốn nạp vào Database
              </span>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs text-slate-700">
                {[
                  { key: 'partners' as PreviewTab, label: '1. Mã Đối tác (NCC/CTV)' },
                  { key: 'customers' as PreviewTab, label: '2. Mã Khách hàng / Học viên' },
                  { key: 'inventory' as PreviewTab, label: '3. Hàng tồn kho đầu kỳ' },
                  { key: 'enrollments' as PreviewTab, label: '4. Khóa học đang dở dang' },
                  { key: 'funds' as PreviewTab, label: '5. Số dư Quỹ đầu kỳ' },
                ].map((item) => (
                  <label key={item.key} className="flex items-center gap-2 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={selectedSheets[item.key]}
                      onChange={(e) =>
                        setSelectedSheets((prev) => ({ ...prev, [item.key]: e.target.checked }))
                      }
                      className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                    />
                    <span>{item.label}</span>
                  </label>
                ))}
              </div>
            </div>
          </div>

          {/* File Picker Box */}
          <div className="border-2 border-dashed border-emerald-300 rounded-2xl bg-emerald-50/40 p-6 text-center">
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx,.xls"
              onChange={handleFileChange}
              className="hidden"
            />
            <div className="flex flex-col items-center gap-2">
              <div className="w-12 h-12 rounded-2xl bg-emerald-100 text-emerald-600 flex items-center justify-center">
                {previewLoading ? <Loader2 className="w-6 h-6 animate-spin" /> : <Upload className="w-6 h-6" />}
              </div>
              <p className="text-sm font-bold text-slate-800">
                {selectedFile ? `Đã chọn file: ${selectedFile.name}` : 'Chọn file Excel (.xlsx) đã điền số liệu đầu kỳ'}
              </p>
              <p className="text-xs text-slate-500">
                Hệ thống sẽ tự động kiểm tra lỗi và cho xem trước dữ liệu trước khi ghi vào cơ sở dữ liệu
              </p>
              <div className="flex flex-wrap items-center justify-center gap-3 mt-2">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={previewLoading || commitLoading}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow transition cursor-pointer disabled:opacity-60"
                >
                  <Upload className="w-4 h-4" />
                  <span>{selectedFile ? 'Chọn file Excel khác' : 'Chọn File Excel (.xlsx)'}</span>
                </button>
                {selectedFile && (
                  <button
                    type="button"
                    onClick={() => runPreview(selectedFile, skipSampleRows)}
                    disabled={previewLoading || commitLoading}
                    className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-semibold transition cursor-pointer"
                  >
                    <Eye className="w-4 h-4" />
                    <span>Kiểm tra lại</span>
                  </button>
                )}
              </div>
            </div>
          </div>

          {errorMsg && (
            <div className="p-4 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span className="font-medium">{errorMsg}</span>
            </div>
          )}

          {/* Commit Success Banner */}
          {commitResult && (
            <div className="p-5 rounded-2xl bg-emerald-50 border border-emerald-200 space-y-3">
              <div className="flex items-center gap-2 text-emerald-800 font-bold text-sm">
                <CheckCircle2 className="w-5 h-5 text-emerald-600" />
                <span>Đã Import số liệu đầu kỳ vào hệ thống thành công!</span>
              </div>
              <div className="grid grid-cols-2 md:grid-cols-5 gap-3 text-xs">
                <div className="bg-white rounded-xl p-3 border border-emerald-100">
                  <div className="text-slate-500">Đối tác</div>
                  <div className="font-bold text-emerald-700 mt-0.5">
                    +{commitResult.stats.partners.created} mới / {commitResult.stats.partners.updated} cập nhật
                  </div>
                </div>
                <div className="bg-white rounded-xl p-3 border border-emerald-100">
                  <div className="text-slate-500">Học viên & Lead</div>
                  <div className="font-bold text-emerald-700 mt-0.5">
                    +{commitResult.stats.students.created} HV / +{commitResult.stats.leads.created} Lead
                  </div>
                </div>
                <div className="bg-white rounded-xl p-3 border border-emerald-100">
                  <div className="text-slate-500">Hàng tồn kho</div>
                  <div className="font-bold text-emerald-700 mt-0.5">
                    {commitResult.stats.inventory.stockUpdated} mã hàng đã chốt tồn
                  </div>
                </div>
                <div className="bg-white rounded-xl p-3 border border-emerald-100">
                  <div className="text-slate-500">Khóa đang dở dang</div>
                  <div className="font-bold text-emerald-700 mt-0.5">
                    +{commitResult.stats.enrollments.created} khóa ({commitResult.stats.enrollments.skipped} bỏ qua)
                  </div>
                </div>
                <div className="bg-white rounded-xl p-3 border border-emerald-100">
                  <div className="text-slate-500">Sổ quỹ đầu kỳ</div>
                  <div className="font-bold text-emerald-700 mt-0.5">
                    +{commitResult.stats.funds.created} phiếu ({commitResult.stats.funds.skipped} bỏ qua)
                  </div>
                </div>
              </div>
              {commitResult.notes?.length > 0 && (
                <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-xl p-3 space-y-1">
                  <div className="font-bold">Ghi chú trong quá trình nạp:</div>
                  {commitResult.notes.map((n: string, i: number) => (
                    <div key={i}>• {n}</div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Preview Section */}
          {previewData && (
            <div className="space-y-4 pt-2 border-t border-slate-200">
              <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
                <div>
                  <h3 className="text-sm font-bold text-slate-800">
                    Kết quả kiểm tra file: <span className="text-emerald-700">{previewData.fileName}</span>
                  </h3>
                  <p className="text-xs text-slate-500">
                    Kiểm tra số liệu dưới đây trước khi bấm nút Xác nhận Import vào Database
                  </p>
                </div>

                <button
                  type="button"
                  onClick={handleCommitImport}
                  disabled={commitLoading || hasErrors || totalSelectedRows === 0}
                  className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow-md transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {commitLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
                  <span>
                    {commitLoading
                      ? 'Đang nạp dữ liệu...'
                      : `Xác Nhận Import (${totalSelectedRows} dòng đã chọn)`}
                  </span>
                </button>
              </div>

              {/* Warnings & Errors */}
              {previewData.errors?.length > 0 && (
                <div className="p-4 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800 space-y-1">
                  <div className="font-bold flex items-center gap-1.5">
                    <AlertCircle className="w-4 h-4" />
                    <span>Phát hiện {previewData.errors.length} lỗi cần sửa trong file Excel:</span>
                  </div>
                  {previewData.errors.map((err: string, i: number) => (
                    <div key={i}>• {err}</div>
                  ))}
                </div>
              )}

              {previewData.warnings?.length > 0 && (
                <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-800 space-y-1">
                  <div className="font-bold flex items-center gap-1.5">
                    <AlertTriangle className="w-4 h-4" />
                    <span>Lưu ý trước khi Import:</span>
                  </div>
                  {previewData.warnings.map((w: string, i: number) => (
                    <div key={i}>• {w}</div>
                  ))}
                </div>
              )}

              {/* Summary Cards */}
              <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
                <button
                  type="button"
                  onClick={() => setActivePreviewTab('partners')}
                  className={`p-3.5 rounded-xl border text-left transition cursor-pointer ${
                    activePreviewTab === 'partners'
                      ? 'bg-indigo-50 border-indigo-400 ring-1 ring-indigo-300'
                      : 'bg-white border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center justify-between text-xs text-slate-500">
                    <span>1. Đối tác</span>
                    <Handshake className="w-4 h-4 text-indigo-500" />
                  </div>
                  <div className="text-xl font-black text-slate-800 mt-1">{previewData.summary.partners}</div>
                  <div className="text-[11px] text-slate-500">Mã đối tác / NCC</div>
                </button>

                <button
                  type="button"
                  onClick={() => setActivePreviewTab('customers')}
                  className={`p-3.5 rounded-xl border text-left transition cursor-pointer ${
                    activePreviewTab === 'customers'
                      ? 'bg-indigo-50 border-indigo-400 ring-1 ring-indigo-300'
                      : 'bg-white border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center justify-between text-xs text-slate-500">
                    <span>2. Khách hàng</span>
                    <Users className="w-4 h-4 text-blue-500" />
                  </div>
                  <div className="text-xl font-black text-slate-800 mt-1">{previewData.summary.customers}</div>
                  <div className="text-[11px] text-slate-500">
                    {previewData.summary.students} Học viên • {previewData.summary.leads} CRM
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setActivePreviewTab('inventory')}
                  className={`p-3.5 rounded-xl border text-left transition cursor-pointer ${
                    activePreviewTab === 'inventory'
                      ? 'bg-indigo-50 border-indigo-400 ring-1 ring-indigo-300'
                      : 'bg-white border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center justify-between text-xs text-slate-500">
                    <span>3. Tồn kho đầu kỳ</span>
                    <Boxes className="w-4 h-4 text-emerald-500" />
                  </div>
                  <div className="text-xl font-black text-slate-800 mt-1">{previewData.summary.inventory}</div>
                  <div className="text-[11px] text-emerald-700 font-semibold">
                    {formatVnd(previewData.summary.totalInventoryValue)}
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setActivePreviewTab('enrollments')}
                  className={`p-3.5 rounded-xl border text-left transition cursor-pointer ${
                    activePreviewTab === 'enrollments'
                      ? 'bg-indigo-50 border-indigo-400 ring-1 ring-indigo-300'
                      : 'bg-white border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center justify-between text-xs text-slate-500">
                    <span>4. Khóa dở dang</span>
                    <BookOpen className="w-4 h-4 text-amber-500" />
                  </div>
                  <div className="text-xl font-black text-slate-800 mt-1">{previewData.summary.enrollments}</div>
                  <div className="text-[11px] text-slate-500">Ghi danh đang học</div>
                </button>

                <button
                  type="button"
                  onClick={() => setActivePreviewTab('funds')}
                  className={`p-3.5 rounded-xl border text-left transition cursor-pointer ${
                    activePreviewTab === 'funds'
                      ? 'bg-indigo-50 border-indigo-400 ring-1 ring-indigo-300'
                      : 'bg-white border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center justify-between text-xs text-slate-500">
                    <span>5. Số dư Quỹ</span>
                    <Wallet className="w-4 h-4 text-purple-500" />
                  </div>
                  <div className="text-xl font-black text-slate-800 mt-1">{previewData.summary.funds}</div>
                  <div className="text-[11px] text-purple-700 font-semibold">
                    {formatVnd(previewData.summary.totalFundCash + previewData.summary.totalFundBank)}
                  </div>
                </button>
              </div>

              {/* Preview Table */}
              <div className="overflow-x-auto rounded-xl border border-slate-200">
                {activePreviewTab === 'partners' && (
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-slate-600 font-bold border-b">
                      <tr>
                        <th className="p-2.5">Mã Đối Tác</th>
                        <th className="p-2.5">Tên Đối Tác</th>
                        <th className="p-2.5">Nhóm</th>
                        <th className="p-2.5">Chi nhánh</th>
                        <th className="p-2.5">SĐT</th>
                        <th className="p-2.5 text-right">Công nợ đầu kỳ</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {previewData.preview.partners.length === 0 ? (
                        <tr><td colSpan={6} className="p-4 text-center text-slate-400">Không có dòng dữ liệu nào trong Sheet 1_MaDoiTac</td></tr>
                      ) : previewData.preview.partners.map((r: any) => (
                        <tr key={r.rowNumber}>
                          <td className="p-2.5 font-mono font-bold text-indigo-700">{r.code}</td>
                          <td className="p-2.5 font-medium text-slate-800">{r.name}</td>
                          <td className="p-2.5">{r.group}</td>
                          <td className="p-2.5">{r.branchCode || '(Mặc định)'}</td>
                          <td className="p-2.5">{r.phone || '-'}</td>
                          <td className="p-2.5 text-right font-semibold">{formatVnd(r.openingPayable)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}

                {activePreviewTab === 'customers' && (
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-slate-600 font-bold border-b">
                      <tr>
                        <th className="p-2.5">Mã KH/HV</th>
                        <th className="p-2.5">Họ tên Học viên</th>
                        <th className="p-2.5">Phụ huynh</th>
                        <th className="p-2.5">SĐT Phụ huynh</th>
                        <th className="p-2.5">Phân loại</th>
                        <th className="p-2.5 text-right">Công nợ đầu kỳ</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {previewData.preview.customers.length === 0 ? (
                        <tr><td colSpan={6} className="p-4 text-center text-slate-400">Không có dòng dữ liệu nào trong Sheet 2_MaKhachHang</td></tr>
                      ) : previewData.preview.customers.map((r: any) => (
                        <tr key={r.rowNumber}>
                          <td className="p-2.5 font-mono font-bold text-blue-700">{r.code}</td>
                          <td className="p-2.5 font-medium text-slate-800">{r.fullName}</td>
                          <td className="p-2.5">{r.parentName}</td>
                          <td className="p-2.5">{r.parentPhone}</td>
                          <td className="p-2.5">
                            <span className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${r.isLead ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-800'}`}>
                              {r.isLead ? 'CRM Lead' : r.customerType}
                            </span>
                          </td>
                          <td className="p-2.5 text-right font-semibold">{formatVnd(r.openingDebt)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}

                {activePreviewTab === 'inventory' && (
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-slate-600 font-bold border-b">
                      <tr>
                        <th className="p-2.5">Mã SKU</th>
                        <th className="p-2.5">Tên hàng hóa / Giáo trình</th>
                        <th className="p-2.5">ĐVT</th>
                        <th className="p-2.5 text-right">Giá vốn</th>
                        <th className="p-2.5 text-right">Giá bán</th>
                        <th className="p-2.5 text-right">SL Tồn đầu kỳ</th>
                        <th className="p-2.5 text-right">Thành tiền tồn</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {previewData.preview.inventory.length === 0 ? (
                        <tr><td colSpan={7} className="p-4 text-center text-slate-400">Không có dòng dữ liệu nào trong Sheet 3_HangTonKho</td></tr>
                      ) : previewData.preview.inventory.map((r: any) => (
                        <tr key={r.rowNumber}>
                          <td className="p-2.5 font-mono font-bold text-emerald-700">{r.sku}</td>
                          <td className="p-2.5 font-medium text-slate-800">{r.name}</td>
                          <td className="p-2.5">{r.unit}</td>
                          <td className="p-2.5 text-right">{formatVnd(r.costPrice)}</td>
                          <td className="p-2.5 text-right">{formatVnd(r.sellingPrice)}</td>
                          <td className="p-2.5 text-right font-bold">{r.openingQty}</td>
                          <td className="p-2.5 text-right font-bold text-emerald-700">{formatVnd(r.openingValue)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}

                {activePreviewTab === 'enrollments' && (
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-slate-600 font-bold border-b">
                      <tr>
                        <th className="p-2.5">Mã HV</th>
                        <th className="p-2.5">Khóa học</th>
                        <th className="p-2.5">Lớp / GV</th>
                        <th className="p-2.5">Ngày bắt đầu</th>
                        <th className="p-2.5 text-right">Đã học / Tổng</th>
                        <th className="p-2.5 text-right">Còn lại</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {previewData.preview.enrollments.length === 0 ? (
                        <tr><td colSpan={6} className="p-4 text-center text-slate-400">Không có dòng dữ liệu nào trong Sheet 4_KhoaHocDangDoDang</td></tr>
                      ) : previewData.preview.enrollments.map((r: any) => (
                        <tr key={r.rowNumber}>
                          <td className="p-2.5 font-mono font-bold text-amber-700">{r.studentCode}</td>
                          <td className="p-2.5 font-medium text-slate-800">{r.courseName}</td>
                          <td className="p-2.5">{[r.className, r.teacherName].filter(Boolean).join(' • ') || '-'}</td>
                          <td className="p-2.5">{r.startDateText || '-'}</td>
                          <td className="p-2.5 text-right">{r.attendedSessions} / {r.totalSessions}</td>
                          <td className="p-2.5 text-right font-bold text-indigo-700">{r.remainingSessions} buổi</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}

                {activePreviewTab === 'funds' && (
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-slate-600 font-bold border-b">
                      <tr>
                        <th className="p-2.5">Mã khoản mục</th>
                        <th className="p-2.5">Loại số dư</th>
                        <th className="p-2.5">Tên Quỹ / Ngân hàng</th>
                        <th className="p-2.5">Hình thức</th>
                        <th className="p-2.5 text-right">Số tiền đầu kỳ</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {previewData.preview.funds.length === 0 ? (
                        <tr><td colSpan={5} className="p-4 text-center text-slate-400">Không có dòng dữ liệu nào trong Sheet 5_SoDuQuy_CongNo</td></tr>
                      ) : previewData.preview.funds.map((r: any) => (
                        <tr key={r.rowNumber}>
                          <td className="p-2.5 font-mono font-bold text-purple-700">{r.code}</td>
                          <td className="p-2.5">{r.balanceType}</td>
                          <td className="p-2.5 font-medium text-slate-800">{r.title}</td>
                          <td className="p-2.5">{r.paymentMethod === 'BANK_TRANSFER' ? 'Chuyển khoản' : 'Tiền mặt'}</td>
                          <td className="p-2.5 text-right font-bold text-purple-700">{formatVnd(r.amount)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Stored Partners Directory */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="p-4 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-slate-800 flex items-center gap-2">
              <Handshake className="w-4 h-4 text-indigo-600" />
              <span>Danh Mục Mã Đối Tác / Nhà Cung Cấp Đã Nạp ({partners.length})</span>
            </h3>
            <p className="text-xs text-slate-500">
              Hiển thị toàn bộ mã đối tác đã nhập từ Sheet 1_MaDoiTac
            </p>
          </div>
          <div className="flex items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={partnerSearch}
                onChange={(e) => setPartnerSearch(e.target.value)}
                placeholder="Tìm mã / tên / SĐT..."
                className="pl-8 pr-3 py-1.5 text-xs rounded-lg border border-slate-200 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
            <button
              type="button"
              onClick={fetchPartners}
              className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 cursor-pointer"
              title="Làm mới"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingPartners ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-600 font-bold border-b uppercase text-[11px]">
              <tr>
                <th className="p-3">Mã Đối Tác</th>
                <th className="p-3">Tên Đối Tác</th>
                <th className="p-3">Nhóm</th>
                <th className="p-3">Chi nhánh</th>
                <th className="p-3">Liên hệ / SĐT</th>
                <th className="p-3 text-right">Công nợ đầu kỳ</th>
                <th className="p-3 text-center">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredPartners.length === 0 ? (
                <tr>
                  <td colSpan={7} className="p-6 text-center text-slate-400">
                    Chưa có mã đối tác nào. Hãy tải file mẫu Excel và Import ở phía trên!
                  </td>
                </tr>
              ) : (
                filteredPartners.map((p) => (
                  <tr key={p.id} className="hover:bg-slate-50">
                    <td className="p-3 font-mono font-bold text-indigo-700">{p.code}</td>
                    <td className="p-3 font-semibold text-slate-800">{p.name}</td>
                    <td className="p-3">{p.group}</td>
                    <td className="p-3">{p.branch?.code || '-'}</td>
                    <td className="p-3">
                      {[p.contactPerson, p.phone].filter(Boolean).join(' • ') || '-'}
                    </td>
                    <td className="p-3 text-right font-semibold text-rose-700">
                      {formatVnd(Number(p.openingPayable || 0))}
                    </td>
                    <td className="p-3 text-center">
                      <button
                        type="button"
                        onClick={() => handleDeletePartner(p.id, p.name)}
                        className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 cursor-pointer"
                        title="Xóa đối tác"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
