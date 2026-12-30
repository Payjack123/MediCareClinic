"use client";
import React, { useState, useEffect, Suspense } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import DoctorSidebar from "@/app/doctor/Sidebar";
import DoctorAccount from "@/components/DoctorAccount";
import PatientAvatar from "@/components/PatientAvatar";
import { notifyNotificationsUpdated } from "@/lib/notifications-client";
import {
  Search,
  CheckCircle2,
  Calendar,
  TestTube,
  Clock,
  CheckCircle,
  AlertCircle,
  AlertTriangle,
  FileText,
  ChevronRight,
  Save,
  FileSignature,
  Activity,
  Loader2,
  X,
  Eye,
  ArrowLeft,
  RefreshCw,
  Plus,
  Pill,
  User,
} from "lucide-react";
import { getLabResults, evaluateLabResult } from "./actions";

const STATUS_CONFIG = {
  waiting: {
    label: "Chờ kết quả",
    color: "bg-amber-100 text-amber-700 border-amber-200",
    icon: Clock,
  },
  has_result: {
    label: "Có kết quả",
    color: "bg-blue-100 text-blue-700 border-blue-200",
    icon: FileText,
  },
  confirmed: {
    label: "Đã xác nhận",
    color: "bg-indigo-100 text-indigo-700 border-indigo-200",
    icon: CheckCircle,
  },
  evaluated: {
    label: "Đã đánh giá",
    color: "bg-green-100 text-green-700 border-green-200",
    icon: FileSignature,
  },
} as const;

type DoctorHeaderInfo = {
  name: string;
  specialty: string | null;
};

type LabResultIndex = {
  name: string;
  result: string;
  min: string;
  max: string;
  unit: string;
  status: string;
};

type LabResultItem = {
  id: string;
  dbId: number;
  patientId: number;
  appointmentId: number | null;
  patientName: string;
  patientCode: string;
  dob: string;
  gender: string;
  phone: string;
  avatar: string | null;
  cccd: string;
  address: string;
  type: string;
  date: string;
  dateOnly: string;
  time: string;
  dateFilterStr: string;
  technician: string;
  status: string;
  indices: LabResultIndex[];
  evaluation: string | null;
  doctorNote: string;
  reason: string;
  canEvaluate: boolean;
  evaluateBlockedReason: string | null;
};

function formatReferenceRange(min: string, max: string): string {
  const hasMin = min.trim().length > 0;
  const hasMax = max.trim().length > 0;
  if (hasMin && hasMax) return `${min} - ${max}`;
  if (hasMin) return min;
  if (hasMax) return `≤ ${max}`;
  return "--";
}

function TestResultsShellFallback() {
  return (
    <div className="min-h-screen flex bg-[#FAFAFA] font-sans text-gray-800">
      <DoctorSidebar activePage="test-results" />
      <main className="flex-1 flex flex-col h-screen overflow-hidden">
        <header className="bg-white border-b border-gray-100 shrink-0 z-30 px-8 py-4 flex items-center justify-between sticky top-0">
          <div>
            <h1 className="text-xl font-bold text-gray-900 leading-none mb-1.5 flex items-center gap-2">
              <TestTube className="w-6 h-6 text-[#2563EB]" />
              Kết quả xét nghiệm
            </h1>
            <div className="text-[13px] text-gray-500">Đang tải dữ liệu...</div>
          </div>
          <DoctorAccount />
        </header>
        <div className="flex-1 flex items-center justify-center">
          <div className="w-8 h-8 border-4 border-[#2563EB] border-t-transparent rounded-full animate-spin"></div>
        </div>
      </main>
    </div>
  );
}

function TestResultsContent() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const rawSelectedId = searchParams.get("id");
  const parsedSelectedId = rawSelectedId ? parseInt(rawSelectedId, 10) : 0;
  const selectedId =
    Number.isSafeInteger(parsedSelectedId) && parsedSelectedId > 0 ? parsedSelectedId : 0;

  const [results, setResults] = useState<LabResultItem[]>([]);
  const [doctorInfo, setDoctorInfo] = useState<DoctorHeaderInfo | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [loadedTick, setLoadedTick] = useState(-1);
  const [loadError, setLoadError] = useState("");
  const [successBanner, setSuccessBanner] = useState<{
    message: string;
    patientId?: number;
  } | null>(null);

  // Filters
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [dateFilter, setDateFilter] = useState("");
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(10);

  // Draft evaluation state keyed by dbId (avoids synchronous setState in useEffect)
  const [draftForId, setDraftForId] = useState<{
    dbId: number;
    evaluation: string;
    doctorNote: string;
  } | null>(null);
  const [saveError, setSaveError] = useState("");
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const loadResults = async () => {
      try {
        const res = await getLabResults();
        if (cancelled) return;
        if (res.success && res.data) {
          setResults(res.data);
          if (res.doctor) setDoctorInfo(res.doctor);
          setLoadError("");
        } else {
          setLoadError(res.message || "Không thể tải danh sách kết quả xét nghiệm.");
        }
      } catch {
        if (!cancelled) {
          setLoadError("Không thể tải danh sách kết quả xét nghiệm.");
        }
      } finally {
        if (!cancelled) {
          setLoadedTick(reloadTick);
        }
      }
    };

    loadResults();
    return () => {
      cancelled = true;
    };
  }, [reloadTick]);

  const isLoading = loadedTick !== reloadTick;
  const selectedResult =
    selectedId > 0 ? results.find((item) => item.dbId === selectedId) || null : null;

  const activeDraft =
    selectedResult && draftForId?.dbId === selectedResult.dbId ? draftForId : null;
  const evaluation = activeDraft ? activeDraft.evaluation : selectedResult?.evaluation || "";
  const doctorNote = activeDraft ? activeDraft.doctorNote : selectedResult?.doctorNote || "";

  const handleOpenResult = (res: LabResultItem) => {
    setSaveError("");
    setSuccessBanner(null);
    setDraftForId({
      dbId: res.dbId,
      evaluation: res.evaluation || "",
      doctorNote: res.doctorNote || "",
    });
    router.replace(`/doctor/test-results?id=${res.dbId}`, { scroll: false });
  };

  const handleBackToList = () => {
    setSaveError("");
    setDraftForId(null);
    router.replace("/doctor/test-results", { scroll: false });
  };

  const handleUpdateEvaluation = (nextEvaluation: string) => {
    if (!selectedResult) return;
    setSaveError("");
    setDraftForId({
      dbId: selectedResult.dbId,
      evaluation: nextEvaluation,
      doctorNote,
    });
  };

  const handleUpdateDoctorNote = (nextNote: string) => {
    if (!selectedResult) return;
    setSaveError("");
    setDraftForId({
      dbId: selectedResult.dbId,
      evaluation,
      doctorNote: nextNote,
    });
  };

  const handleSaveEvaluation = async () => {
    if (isSaving || !selectedResult) return;
    if (!selectedResult.canEvaluate) {
      setSaveError(
        selectedResult.evaluateBlockedReason ||
          "Không thể đánh giá kết quả xét nghiệm cho lượt khám này lúc này."
      );
      return;
    }
    if (!evaluation) {
      setSaveError("Vui lòng chọn tình trạng đánh giá (Bình thường / Cần theo dõi / Bất thường).");
      return;
    }

    setSaveError("");
    setIsSaving(true);
    try {
      const res = await evaluateLabResult(selectedResult.dbId, evaluation, doctorNote.trim());
      if (res.success) {
        notifyNotificationsUpdated();
        const patientName = selectedResult.patientName;
        const patientId = selectedResult.patientId;
        const orderCode = selectedResult.id;
        setDraftForId(null);
        setReloadTick((tick) => tick + 1);
        setSuccessBanner({
          message: `Đã lưu đánh giá kết quả xét nghiệm ${orderCode} cho bệnh nhân ${patientName}.`,
          patientId,
        });
        router.replace("/doctor/test-results", { scroll: false });
      } else {
        setSaveError(res.message || "Không thể lưu đánh giá kết quả xét nghiệm.");
      }
    } catch {
      setSaveError("Đã xảy ra lỗi khi lưu đánh giá kết quả xét nghiệm.");
    } finally {
      setIsSaving(false);
    }
  };

  // Filtering
  const filteredResults = results.filter((res) => {
    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase();
      if (
        !res.patientName.toLowerCase().includes(q) &&
        !res.patientCode.toLowerCase().includes(q) &&
        !res.id.toLowerCase().includes(q) &&
        !res.type.toLowerCase().includes(q)
      ) {
        return false;
      }
    }
    if (statusFilter !== "all" && res.status !== statusFilter) {
      return false;
    }
    if (dateFilter && res.dateFilterStr !== dateFilter) {
      return false;
    }
    return true;
  });

  const totalPages = Math.ceil(filteredResults.length / itemsPerPage);
  const safeCurrentPage = totalPages > 0 ? Math.min(currentPage, totalPages) : 1;
  const paginatedResults = filteredResults.slice(
    (safeCurrentPage - 1) * itemsPerPage,
    safeCurrentPage * itemsPerPage
  );

  const isEvaluated = selectedResult?.status === "evaluated";
  const canEditEvaluation = Boolean(selectedResult && !isEvaluated && selectedResult.canEvaluate);
  const canSubmitEvaluation = canEditEvaluation && !isSaving && evaluation.length > 0;

  return (
    <div className="min-h-screen flex bg-[#FAFAFA] font-sans text-gray-800">
      <DoctorSidebar activePage="test-results" />

      <main className="flex-1 flex flex-col h-screen overflow-hidden">
        {/* TOP HEADER — luôn giữ cố định để không remount Sidebar/NotificationBell */}
        <header className="bg-white border-b border-gray-100 shrink-0 z-30 px-8 py-4 flex items-center justify-between sticky top-0">
          <div className="flex items-center gap-4">
            {selectedId > 0 && (
              <button
                type="button"
                onClick={handleBackToList}
                className="p-2 hover:bg-gray-50 rounded-full transition-colors text-gray-500"
                title="Quay lại danh sách kết quả xét nghiệm"
              >
                <ArrowLeft size={20} />
              </button>
            )}
            <div>
              <h1 className="text-xl font-bold text-gray-900 leading-none mb-1.5 flex items-center gap-2">
                {selectedId > 0 ? (
                  <>
                    Chi tiết kết quả xét nghiệm
                    {selectedResult && (
                      <>
                        <span className="text-gray-300">|</span>
                        <span className="text-[#2563EB]">{selectedResult.patientName}</span>
                      </>
                    )}
                  </>
                ) : (
                  <>
                    <TestTube className="w-6 h-6 text-[#2563EB]" />
                    Kết quả xét nghiệm
                  </>
                )}
              </h1>
              <div className="text-[13px] text-gray-500 flex items-center gap-1.5">
                <span>
                  {selectedId > 0
                    ? selectedResult
                      ? `Mã phiếu ${selectedResult.id} · ${selectedResult.type}`
                      : "Đang tải chi tiết kết quả xét nghiệm..."
                    : "Danh sách, xem chi tiết và đánh giá kết quả xét nghiệm"}
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-3">
            {selectedId === 0 ? (
              <>
                <button
                  type="button"
                  onClick={() => setReloadTick((tick) => tick + 1)}
                  disabled={isLoading}
                  className="hidden sm:inline-flex items-center gap-1.5 px-3.5 py-2.5 bg-white border border-gray-200 rounded-xl text-xs font-bold text-gray-700 hover:bg-gray-50 transition-colors disabled:opacity-50"
                >
                  <RefreshCw size={14} className={isLoading ? "animate-spin" : ""} /> Làm mới
                </button>
                <Link
                  href="/doctor/test-orders"
                  className="flex items-center gap-2 px-4 py-2.5 bg-[#2563EB] text-white rounded-xl text-sm font-bold shadow-sm hover:bg-blue-700 transition-all"
                >
                  <Plus size={17} /> Chỉ định XN
                </Link>
              </>
            ) : (
              <button
                type="button"
                onClick={handleBackToList}
                className="hidden sm:inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-gray-700 bg-gray-50 hover:bg-gray-100 border border-gray-200 rounded-xl transition-colors"
              >
                Danh sách kết quả
              </button>
            )}
            <DoctorAccount
              fullName={doctorInfo?.name}
              specialty={doctorInfo?.specialty}
            />
          </div>
        </header>

        {/* CHẾ ĐỘ 1: DANH SÁCH KẾT QUẢ XÉT NGHIỆM */}
        {selectedId === 0 ? (
          <div className="flex-1 overflow-y-auto p-8 custom-scrollbar">
            <div className="max-w-7xl mx-auto space-y-5">
              {successBanner && (
                <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-2xl px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 text-sm font-semibold">
                    <CheckCircle2 size={18} className="text-emerald-600 shrink-0" />
                    <span>{successBanner.message}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    {successBanner.patientId && (
                      <Link
                        href={`/doctor/prescriptions/create?patientId=${successBanner.patientId}`}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-emerald-600 text-white rounded-xl text-xs font-bold hover:bg-emerald-700 transition-colors shadow-sm"
                      >
                        <Pill size={14} /> Kê đơn thuốc
                      </Link>
                    )}
                    <button
                      type="button"
                      onClick={() => setSuccessBanner(null)}
                      className="p-1 text-emerald-600 hover:bg-emerald-100 rounded-lg transition-colors"
                      aria-label="Đóng thông báo"
                    >
                      <X size={16} />
                    </button>
                  </div>
                </div>
              )}

              {loadError && (
                <div className="bg-red-50 border border-red-200 text-red-700 rounded-2xl px-5 py-3.5 flex items-center gap-2.5 text-sm font-semibold">
                  <AlertTriangle size={18} className="shrink-0 text-red-600" />
                  <span>{loadError}</span>
                </div>
              )}

              <div className="bg-white border border-gray-200 rounded-2xl shadow-sm flex flex-col overflow-hidden">
                {/* Filters */}
                <div className="p-4 border-b border-gray-100 flex flex-wrap items-center gap-4 bg-gray-50/50">
                  <div className="relative flex-1 min-w-[260px]">
                    <Search className="w-5 h-5 absolute left-4 top-1/2 -translate-y-1/2 text-gray-400" />
                    <input
                      type="text"
                      placeholder="Tìm theo tên BN, mã BN, mã phiếu, loại XN..."
                      className="w-full pl-11 pr-4 py-2.5 bg-white border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all font-medium"
                      value={searchQuery}
                      onChange={(e) => {
                        setSearchQuery(e.target.value);
                        setCurrentPage(1);
                      }}
                    />
                  </div>

                  <select
                    className="py-2.5 px-4 bg-white border border-gray-200 rounded-xl text-sm font-medium focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 text-gray-700 min-w-[160px]"
                    value={statusFilter}
                    onChange={(e) => {
                      setStatusFilter(e.target.value);
                      setCurrentPage(1);
                    }}
                  >
                    <option value="all">Trạng thái (Tất cả)</option>
                    <option value="has_result">Có kết quả</option>
                    <option value="evaluated">Đã đánh giá</option>
                    <option value="waiting">Chờ kết quả</option>
                  </select>

                  <div className="flex items-center gap-2 bg-white border border-gray-200 rounded-xl px-4 py-2.5">
                    <span className="text-sm font-medium text-gray-500 whitespace-nowrap">Ngày:</span>
                    <input
                      type="date"
                      className="text-sm font-medium focus:outline-none text-gray-700 cursor-pointer bg-transparent min-w-[130px]"
                      value={dateFilter}
                      onChange={(e) => {
                        setDateFilter(e.target.value);
                        setCurrentPage(1);
                      }}
                    />
                  </div>
                </div>

                {/* Table */}
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse min-w-[960px]">
                    <thead className="bg-gray-50/80">
                      <tr className="border-b border-gray-200 text-gray-500 text-xs uppercase tracking-wider">
                        <th className="px-6 py-4 font-bold text-gray-700 whitespace-nowrap w-16">STT</th>
                        <th className="px-6 py-4 font-bold text-gray-700 whitespace-nowrap min-w-[200px]">Bệnh nhân</th>
                        <th className="px-6 py-4 font-bold text-gray-700 whitespace-nowrap">Mã phiếu</th>
                        <th className="px-6 py-4 font-bold text-gray-700 whitespace-nowrap">Loại xét nghiệm</th>
                        <th className="px-6 py-4 font-bold text-gray-700 whitespace-nowrap">Ngày giờ</th>
                        <th className="px-6 py-4 font-bold text-gray-700 whitespace-nowrap text-center">Trạng thái</th>
                        <th className="px-6 py-4 font-bold text-gray-700 whitespace-nowrap text-right">Thao tác</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {isLoading ? (
                        <tr>
                          <td colSpan={7} className="px-6 py-16 text-center text-gray-500 bg-gray-50/50">
                            <div className="flex flex-col items-center">
                              <div className="w-8 h-8 border-4 border-blue-200 border-t-blue-600 rounded-full animate-spin mb-3"></div>
                              Đang tải danh sách kết quả xét nghiệm...
                            </div>
                          </td>
                        </tr>
                      ) : paginatedResults.length > 0 ? (
                        paginatedResults.map((res, index) => {
                          const statusCfg =
                            STATUS_CONFIG[res.status as keyof typeof STATUS_CONFIG] ||
                            STATUS_CONFIG.waiting;
                          const StatusIcon = statusCfg.icon;

                          return (
                            <tr key={res.dbId} className="hover:bg-blue-50/50 transition-colors group">
                              <td className="px-6 py-4 text-sm text-gray-500 font-medium">
                                {(safeCurrentPage - 1) * itemsPerPage + index + 1}
                              </td>
                              <td className="px-6 py-4">
                                <div className="flex items-center gap-3">
                                  <PatientAvatar fullName={res.patientName} size="base" />
                                  <div>
                                    <div className="font-bold text-gray-900 group-hover:text-blue-700 transition-colors">
                                      {res.patientName}
                                    </div>
                                    <div className="text-xs text-gray-500">{res.patientCode}</div>
                                  </div>
                                </div>
                              </td>
                              <td className="px-6 py-4 text-sm font-bold text-[#2563EB] whitespace-nowrap">
                                {res.id}
                              </td>
                              <td className="px-6 py-4">
                                <div
                                  className="inline-flex items-center gap-1.5 text-sm font-bold text-gray-800 bg-gray-100 px-3 py-1 rounded-lg max-w-[260px]"
                                  title={res.type}
                                >
                                  <TestTube className="w-4 h-4 text-gray-500 shrink-0" />
                                  <span className="truncate">{res.type}</span>
                                </div>
                              </td>
                              <td className="px-6 py-4 whitespace-nowrap">
                                <div className="text-sm font-bold text-gray-900 mb-0.5 flex items-center gap-1.5">
                                  <Clock className="w-4 h-4 text-gray-400" /> {res.time}
                                </div>
                                <div className="text-xs text-gray-500 flex items-center gap-1 mt-0.5">
                                  <Calendar className="w-3 h-3" /> {res.dateOnly}
                                </div>
                              </td>
                              <td className="px-6 py-4 text-center whitespace-nowrap">
                                <span
                                  className={`px-2.5 py-1 text-xs font-bold rounded-md border inline-flex items-center justify-center gap-1 ${statusCfg.color}`}
                                >
                                  <StatusIcon className="w-3.5 h-3.5" />
                                  {statusCfg.label}
                                </span>
                              </td>
                              <td className="px-6 py-4 text-right whitespace-nowrap">
                                <button
                                  type="button"
                                  onClick={() => handleOpenResult(res)}
                                  className="px-4 py-2 bg-white text-blue-600 hover:bg-blue-50 font-bold text-sm rounded-xl transition-all shadow-sm border border-blue-200 inline-flex items-center justify-center gap-1.5 ml-auto min-w-[130px]"
                                >
                                  <Eye className="w-4 h-4" />
                                  {res.status === "evaluated" ? "Xem đánh giá" : "Xem & Đánh giá"}
                                </button>
                              </td>
                            </tr>
                          );
                        })
                      ) : (
                        <tr>
                          <td colSpan={7} className="px-6 py-16 text-center text-gray-500 bg-gray-50/50">
                            <div className="flex flex-col items-center">
                              <Activity className="w-12 h-12 text-gray-300 mb-3" />
                              <div className="text-gray-500">Chưa có kết quả xét nghiệm nào phù hợp.</div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>

                {/* Pagination */}
                <div className="p-4 border-t border-gray-100 flex items-center justify-between bg-white">
                  <div className="flex items-center gap-2 text-sm text-gray-600 font-medium">
                    <span>Hiển thị</span>
                    <select
                      className="border border-gray-200 rounded-lg px-2.5 py-1.5 focus:outline-none focus:ring-2 focus:ring-blue-500 bg-gray-50"
                      value={itemsPerPage}
                      onChange={(e) => {
                        setItemsPerPage(Number(e.target.value));
                        setCurrentPage(1);
                      }}
                    >
                      <option value="10">10</option>
                      <option value="20">20</option>
                      <option value="50">50</option>
                    </select>
                    <span>kết quả mỗi trang</span>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={safeCurrentPage === 1}
                      onClick={() => setCurrentPage((prev) => Math.max(prev - 1, 1))}
                      className="p-1.5 rounded-lg border border-gray-200 text-gray-500 hover:bg-gray-50 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                    >
                      <ChevronRight className="w-5 h-5 rotate-180" />
                    </button>
                    {Array.from({ length: totalPages }).map((_, idx) => (
                      <button
                        type="button"
                        key={idx}
                        onClick={() => setCurrentPage(idx + 1)}
                        className={`w-8 h-8 rounded-lg text-sm font-bold flex items-center justify-center transition-colors ${
                          safeCurrentPage === idx + 1
                            ? "bg-blue-600 text-white shadow-md shadow-blue-500/20"
                            : "text-gray-600 hover:bg-gray-100 border border-transparent hover:border-gray-200"
                        }`}
                      >
                        {idx + 1}
                      </button>
                    ))}
                    <button
                      type="button"
                      disabled={safeCurrentPage === totalPages || totalPages === 0}
                      onClick={() => setCurrentPage((prev) => Math.min(prev + 1, totalPages))}
                      className="p-1.5 rounded-lg border border-gray-200 text-gray-500 hover:bg-gray-50 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                    >
                      <ChevronRight className="w-5 h-5" />
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        ) : isLoading ? (
          <div className="flex-1 flex flex-col items-center justify-center text-gray-400 gap-3">
            <div className="w-8 h-8 border-4 border-[#2563EB] border-t-transparent rounded-full animate-spin"></div>
            <p className="text-sm">Đang tải chi tiết kết quả xét nghiệm...</p>
          </div>
        ) : !selectedResult ? (
          <div className="flex-1 flex items-center justify-center p-8">
            <div className="bg-white p-8 rounded-2xl border border-gray-100 shadow-sm text-center max-w-md">
              <div className="w-14 h-14 bg-blue-50 text-[#2563EB] rounded-full flex items-center justify-center mx-auto mb-4">
                <Activity size={26} />
              </div>
              <h2 className="text-lg font-bold text-gray-900 mb-2">Không tìm thấy kết quả xét nghiệm</h2>
              <p className="text-sm text-gray-500 mb-6">
                Phiếu xét nghiệm không tồn tại, đang ở bản nháp hoặc không thuộc quyền phụ trách của bạn.
              </p>
              <button
                type="button"
                onClick={handleBackToList}
                className="px-5 py-2.5 bg-[#2563EB] text-white rounded-xl text-sm font-bold shadow-sm hover:bg-blue-700 transition-colors"
              >
                Quay lại danh sách kết quả
              </button>
            </div>
          </div>
        ) : (
          /* CHẾ ĐỘ 2: CHI TIẾT & ĐÁNH GIÁ KẾT QUẢ XÉT NGHIỆM NGAY TRONG TRANG */
          <>
            <div className="flex-1 overflow-y-auto px-8 py-8 pb-28 custom-scrollbar">
              <div className="max-w-5xl mx-auto space-y-6">
                {!isEvaluated && !selectedResult.canEvaluate && (
                  <div className="bg-red-50 border border-red-200 text-red-700 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-start gap-3">
                      <AlertTriangle size={20} className="shrink-0 mt-0.5 text-red-600" />
                      <div>
                        <p className="font-bold text-sm">Không thể đánh giá kết quả xét nghiệm lúc này</p>
                        <p className="text-sm mt-1">
                          {selectedResult.evaluateBlockedReason ||
                            "Bệnh nhân hiện không có lượt khám hợp lệ với bạn để đánh giá kết quả xét nghiệm."}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={handleBackToList}
                      className="shrink-0 px-4 py-2 bg-white border border-red-200 text-red-700 rounded-xl text-xs font-bold hover:bg-red-100/60 transition-colors"
                    >
                      Quay lại danh sách
                    </button>
                  </div>
                )}

                {saveError && (
                  <div className="bg-red-50 border border-red-200 text-red-700 rounded-2xl p-4 flex items-center gap-3 text-sm font-semibold">
                    <AlertTriangle size={18} className="shrink-0 text-red-600" />
                    <span>{saveError}</span>
                  </div>
                )}

                {/* 1 & 2. THÔNG TIN BỆNH NHÂN & PHIẾU XÉT NGHIỆM */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  <div className="bg-white border border-gray-200 rounded-2xl shadow-sm overflow-hidden">
                    <div className="px-5 py-3.5 border-b border-gray-100 bg-gray-50/50 flex items-center gap-2">
                      <User size={16} className="text-[#2563EB]" />
                      <h2 className="text-sm font-bold text-gray-900">1. Thông tin bệnh nhân</h2>
                    </div>
                    <div className="p-5">
                      <div className="flex gap-4 items-center mb-4">
                        <PatientAvatar fullName={selectedResult.patientName} size="sm" className="h-14 w-14 text-lg" />
                        <div>
                          <p className="text-base font-black text-gray-900">{selectedResult.patientName}</p>
                          <p className="text-xs font-bold text-[#2563EB] mt-0.5">{selectedResult.patientCode}</p>
                        </div>
                      </div>
                      <div className="grid grid-cols-2 gap-y-2.5 text-sm">
                        <div>
                          <span className="text-gray-500">Ngày sinh:</span>{" "}
                          <span className="font-bold text-gray-900 ml-1">{selectedResult.dob}</span>
                        </div>
                        <div>
                          <span className="text-gray-500">Giới tính:</span>{" "}
                          <span className="font-bold text-gray-900 ml-1">{selectedResult.gender}</span>
                        </div>
                        <div>
                          <span className="text-gray-500">SĐT:</span>{" "}
                          <span className="font-bold text-gray-900 ml-1">{selectedResult.phone}</span>
                        </div>
                        <div>
                          <span className="text-gray-500">CCCD:</span>{" "}
                          <span className="font-bold text-gray-900 ml-1">{selectedResult.cccd}</span>
                        </div>
                        <div className="col-span-2 truncate" title={selectedResult.address}>
                          <span className="text-gray-500">Địa chỉ:</span>{" "}
                          <span className="font-bold text-gray-900 ml-1">{selectedResult.address}</span>
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="bg-white border border-gray-200 rounded-2xl shadow-sm overflow-hidden">
                    <div className="px-5 py-3.5 border-b border-gray-100 bg-gray-50/50 flex items-center gap-2">
                      <TestTube size={16} className="text-[#2563EB]" />
                      <h2 className="text-sm font-bold text-gray-900">2. Thông tin phiếu xét nghiệm</h2>
                    </div>
                    <div className="p-5 space-y-3 text-sm">
                      <div className="flex justify-between items-start gap-4">
                        <span className="text-gray-500 shrink-0">Loại xét nghiệm:</span>
                        <span className="font-bold text-blue-700 bg-blue-50 px-2.5 py-0.5 rounded text-right">
                          {selectedResult.type}
                        </span>
                      </div>
                      <div className="flex justify-between items-center">
                        <span className="text-gray-500">Trạng thái:</span>
                        {(() => {
                          const statusCfg =
                            STATUS_CONFIG[selectedResult.status as keyof typeof STATUS_CONFIG] ||
                            STATUS_CONFIG.waiting;
                          const StatusIcon = statusCfg.icon;
                          return (
                            <span
                              className={`px-2.5 py-1 rounded-full text-xs font-bold border inline-flex items-center gap-1 ${statusCfg.color}`}
                            >
                              <StatusIcon className="w-3.5 h-3.5" />
                              {statusCfg.label}
                            </span>
                          );
                        })()}
                      </div>
                      <div className="flex justify-between">
                        <span className="text-gray-500">Ngày giờ:</span>
                        <span className="font-bold text-gray-900">
                          {selectedResult.time} · {selectedResult.dateOnly}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-gray-500">Kỹ thuật viên:</span>
                        <span className="font-bold text-gray-900">{selectedResult.technician}</span>
                      </div>
                      {selectedResult.reason && (
                        <div className="pt-2 border-t border-gray-100">
                          <span className="text-xs font-bold text-gray-500 uppercase">Yêu cầu lâm sàng:</span>
                          <p className="text-sm text-gray-800 font-medium mt-0.5">{selectedResult.reason}</p>
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* 3. CHI TIẾT CÁC CHỈ SỐ */}
                {selectedResult.indices.length > 0 ? (
                  <div className="bg-white rounded-2xl shadow-sm border border-gray-200 overflow-hidden">
                    <div className="px-6 py-4 border-b border-gray-100 bg-gray-50/50 flex justify-between items-center">
                      <h3 className="font-bold text-gray-900 text-[15px] flex items-center gap-2">
                        <Activity className="w-5 h-5 text-[#2563EB]" />
                        3. Chi tiết các chỉ số xét nghiệm
                      </h3>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-sm">
                        <thead className="bg-gray-50 text-gray-600 font-bold text-xs uppercase border-b border-gray-200">
                          <tr>
                            <th className="px-6 py-3 whitespace-nowrap">Tên chỉ số</th>
                            <th className="px-6 py-3 whitespace-nowrap">Kết quả</th>
                            <th className="px-6 py-3 text-gray-500 whitespace-nowrap">Khoảng tham chiếu</th>
                            <th className="px-6 py-3 text-gray-500 whitespace-nowrap">Đơn vị</th>
                            <th className="px-6 py-3 text-right whitespace-nowrap">Đánh giá</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-100">
                          {selectedResult.indices.map((idx, i) => (
                            <tr
                              key={i}
                              className={`hover:bg-gray-50/50 transition-colors ${
                                idx.status === "abnormal" ? "bg-red-50/30" : ""
                              }`}
                            >
                              <td className="px-6 py-4 font-bold text-gray-900">{idx.name}</td>
                              <td
                                className={`px-6 py-4 font-black text-base ${
                                  idx.status === "abnormal" ? "text-red-600" : "text-gray-900"
                                }`}
                              >
                                {idx.result}
                              </td>
                              <td className="px-6 py-4 text-gray-600 font-medium">
                                {formatReferenceRange(idx.min, idx.max)}
                              </td>
                              <td className="px-6 py-4 text-gray-500">{idx.unit || "--"}</td>
                              <td className="px-6 py-4 text-right">
                                {idx.status === "normal" ? (
                                  <span className="inline-flex items-center gap-1 text-green-700 bg-green-100/50 px-2.5 py-1 rounded-md text-xs font-bold border border-green-200">
                                    <CheckCircle className="w-3.5 h-3.5" /> Bình thường
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center gap-1 text-red-700 bg-red-100/50 px-2.5 py-1 rounded-md text-xs font-bold border border-red-200">
                                    <AlertCircle className="w-3.5 h-3.5" /> Bất thường
                                  </span>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                ) : (
                  <div className="bg-white rounded-2xl shadow-sm border border-gray-200 p-10 text-center flex flex-col items-center justify-center">
                    <Clock className="w-12 h-12 text-gray-300 mb-4 animate-pulse" />
                    <h3 className="text-lg font-bold text-gray-800 mb-1">Đang chờ kết quả</h3>
                    <p className="text-gray-500 text-sm">
                      Kỹ thuật viên chưa cập nhật kết quả cho xét nghiệm này.
                    </p>
                  </div>
                )}

                {/* 4. BÁC SĨ ĐÁNH GIÁ & KẾT LUẬN */}
                {selectedResult.status !== "waiting" && (
                  <div className="bg-white rounded-2xl shadow-sm border border-indigo-200 overflow-hidden relative">
                    <div className="absolute top-0 right-0 w-32 h-32 bg-indigo-50 rounded-bl-full -z-0"></div>
                    <div className="px-6 py-4 border-b border-gray-100 bg-white relative z-10">
                      <h3 className="font-bold text-indigo-900 text-[15px] flex items-center gap-2">
                        <FileSignature className="w-5 h-5 text-indigo-500" />
                        4. Bác sĩ đánh giá & Kết luận
                      </h3>
                    </div>

                    <div className="p-6 relative z-10 grid grid-cols-1 lg:grid-cols-2 gap-8">
                      {/* Left: Radios */}
                      <div>
                        <label className="block text-sm font-bold text-gray-900 mb-3">
                          Đánh giá chung <span className="text-red-500">*</span>
                        </label>
                        <div className="space-y-3">
                          <label
                            className={`flex items-center gap-3 p-4 border rounded-xl transition-all shadow-sm ${
                              evaluation === "normal"
                                ? "border-green-500 bg-green-50 ring-2 ring-green-500/20"
                                : "border-gray-200 hover:border-gray-300 hover:bg-gray-50"
                            } ${!canEditEvaluation ? "opacity-75 cursor-not-allowed" : "cursor-pointer"}`}
                          >
                            <input
                              type="radio"
                              name="evaluation"
                              value="normal"
                              checked={evaluation === "normal"}
                              onChange={() => handleUpdateEvaluation("normal")}
                              disabled={!canEditEvaluation}
                              className="w-4 h-4 text-green-600 focus:ring-green-500 disabled:opacity-50"
                            />
                            <div>
                              <p className={`font-bold text-sm ${evaluation === "normal" ? "text-green-800" : "text-gray-900"}`}>
                                Bình thường
                              </p>
                              <p className="text-xs text-gray-500 font-medium">Các chỉ số trong giới hạn an toàn</p>
                            </div>
                          </label>

                          <label
                            className={`flex items-center gap-3 p-4 border rounded-xl transition-all shadow-sm ${
                              evaluation === "monitor"
                                ? "border-amber-500 bg-amber-50 ring-2 ring-amber-500/20"
                                : "border-gray-200 hover:border-gray-300 hover:bg-gray-50"
                            } ${!canEditEvaluation ? "opacity-75 cursor-not-allowed" : "cursor-pointer"}`}
                          >
                            <input
                              type="radio"
                              name="evaluation"
                              value="monitor"
                              checked={evaluation === "monitor"}
                              onChange={() => handleUpdateEvaluation("monitor")}
                              disabled={!canEditEvaluation}
                              className="w-4 h-4 text-amber-600 focus:ring-amber-500 disabled:opacity-50"
                            />
                            <div>
                              <p className={`font-bold text-sm ${evaluation === "monitor" ? "text-amber-800" : "text-gray-900"}`}>
                                Cần theo dõi thêm
                              </p>
                              <p className="text-xs text-gray-500 font-medium">Có dấu hiệu rủi ro, cần chú ý</p>
                            </div>
                          </label>

                          <label
                            className={`flex items-center gap-3 p-4 border rounded-xl transition-all shadow-sm ${
                              evaluation === "abnormal"
                                ? "border-red-500 bg-red-50 ring-2 ring-red-500/20"
                                : "border-gray-200 hover:border-gray-300 hover:bg-gray-50"
                            } ${!canEditEvaluation ? "opacity-75 cursor-not-allowed" : "cursor-pointer"}`}
                          >
                            <input
                              type="radio"
                              name="evaluation"
                              value="abnormal"
                              checked={evaluation === "abnormal"}
                              onChange={() => handleUpdateEvaluation("abnormal")}
                              disabled={!canEditEvaluation}
                              className="w-4 h-4 text-red-600 focus:ring-red-500 disabled:opacity-50"
                            />
                            <div>
                              <p className={`font-bold text-sm ${evaluation === "abnormal" ? "text-red-800" : "text-gray-900"}`}>
                                Bất thường / Nguy hiểm
                              </p>
                              <p className="text-xs text-gray-500 font-medium">Chỉ số vượt mức, cần điều trị</p>
                            </div>
                          </label>
                        </div>
                      </div>

                      {/* Right: Notes */}
                      <div className="flex flex-col">
                        <label className="block text-sm font-bold text-gray-900 mb-3">
                          Ghi chú chuyên môn (Kết luận)
                        </label>
                        <textarea
                          rows={6}
                          value={doctorNote}
                          disabled={!canEditEvaluation}
                          onChange={(e) => handleUpdateDoctorNote(e.target.value)}
                          placeholder="Nhập nhận xét, đánh giá của bác sĩ về kết quả này..."
                          className="w-full p-4 border border-gray-300 rounded-xl text-sm text-gray-900 font-medium placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 transition-all resize-none shadow-sm flex-1 bg-white disabled:bg-gray-50 disabled:text-gray-600 disabled:cursor-not-allowed"
                        />
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* BOTTOM FIXED ACTION BAR (đồng bộ với /doctor/records/create & /doctor/test-orders) */}
            <div className="bg-white border-t border-gray-100 px-8 py-4 shrink-0 flex items-center justify-between z-20">
              <button
                type="button"
                onClick={handleBackToList}
                className="flex items-center gap-2 px-5 py-2.5 text-[13px] font-bold text-gray-600 bg-white border border-gray-200 rounded-xl hover:bg-gray-50 transition-colors"
              >
                <ArrowLeft size={16} /> Quay lại danh sách
              </button>

              <div className="flex items-center gap-3">
                {!isEvaluated ? (
                  <button
                    type="button"
                    onClick={handleSaveEvaluation}
                    disabled={!canSubmitEvaluation}
                    className="flex items-center gap-2 px-7 py-2.5 bg-[#2563EB] hover:bg-blue-700 text-white text-[13px] font-bold rounded-xl shadow-md transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {isSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                    {isSaving ? "Đang lưu..." : "Lưu đánh giá & Cập nhật bệnh án"}
                  </button>
                ) : (
                  <>
                    <div className="bg-green-50 border border-green-200 rounded-xl px-4 py-2.5 flex items-center gap-2 text-green-700 text-[13px] font-bold">
                      <CheckCircle2 size={16} /> Đã lưu đánh giá
                    </div>
                    <Link
                      href={`/doctor/prescriptions/create?patientId=${selectedResult.patientId}`}
                      className="flex items-center gap-1.5 px-5 py-2.5 bg-[#2563EB] hover:bg-blue-700 text-white text-[13px] font-bold rounded-xl shadow-sm transition-colors"
                    >
                      <Pill size={16} /> Kê đơn thuốc
                    </Link>
                  </>
                )}
              </div>
            </div>
          </>
        )}
      </main>
    </div>
  );
}

export default function TestResultsPage() {
  return (
    <Suspense fallback={<TestResultsShellFallback />}>
      <TestResultsContent />
    </Suspense>
  );
}
