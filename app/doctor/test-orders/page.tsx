"use client";
import React, { useState, useEffect } from "react";
import Link from "next/link";
import DoctorSidebar from "@/app/doctor/Sidebar";
import DoctorAccount from "@/components/DoctorAccount";
import PatientAvatar from "@/components/PatientAvatar";
import { notifyNotificationsUpdated } from "@/lib/notifications-client";
import {
  Plus,
  Search,
  FileText,
  Clock,
  AlertTriangle,
  X,
  Check,
  FileSignature,
  Save,
  ChevronRight,
  User,
  CreditCard,
  Eye,
  ArrowLeft,
  ArrowRightLeft,
  RefreshCw,
  Users,
  Stethoscope,
  CalendarCheck,
  CheckCircle2,
} from "lucide-react";
import {
  getEligiblePatientsForTestOrder,
  getTestOrders,
  createTestOrder,
} from "./actions";

const AVAILABLE_TESTS = [
  { id: "tn1", name: "Công thức máu", type: "Huyết học", price: 150000 },
  { id: "tn2", name: "Đường huyết (Glucose)", type: "Sinh hóa", price: 50000 },
  { id: "tn3", name: "HbA1c", type: "Sinh hóa", price: 120000 },
  { id: "tn4", name: "Mỡ máu (Bộ Lipid)", type: "Sinh hóa", price: 200000 },
  { id: "tn5", name: "Men gan (AST, ALT)", type: "Sinh hóa", price: 100000 },
  { id: "tn6", name: "Ure, Creatinin", type: "Sinh hóa", price: 80000 },
  { id: "tn7", name: "Tổng phân tích nước tiểu", type: "Nước tiểu", price: 60000 },
];

const STATUS_CONFIG = {
  draft: { label: "Bản nháp", color: "bg-gray-100 text-gray-700 border-gray-200" },
  ordered: { label: "Đã chỉ định", color: "bg-blue-100 text-blue-700 border-blue-200" },
  in_progress: { label: "Đang thực hiện", color: "bg-amber-100 text-amber-700 border-amber-200" },
  has_result: { label: "Đã có kết quả", color: "bg-green-100 text-green-700 border-green-200" },
  evaluated: { label: "Bác sĩ đã xem", color: "bg-indigo-100 text-indigo-700 border-indigo-200" },
  cancelled: { label: "Đã hủy", color: "bg-red-100 text-red-700 border-red-200" },
} as const;

type DoctorHeaderInfo = {
  name: string;
  specialty: string | null;
};

type TestOrderItem = {
  id: string;
  dbId: number;
  patientName: string;
  patientCode: string;
  dob: string;
  gender: string;
  phone: string;
  avatar: string | null;
  cccd: string;
  address: string;
  date: string;
  dateOnly: string;
  time: string;
  dateFilterStr: string;
  doctor: string;
  tests: string[];
  priority: string;
  reason: string;
  instructions: string;
  status: string;
};

type EligibleTestCandidate = {
  appointmentId: number;
  appointmentCode: string;
  bookingDate: string;
  bookingTime: string;
  status: string;
  rawStatus: string;
  reason: string;
  patientId: number;
  patientCode: string;
  patientName: string;
  gender: string;
  dob: string;
  phone: string;
  cccd: string;
  address: string;
  avatar: string | null;
  canSelect: boolean;
  blockReason: string | null;
};

type SelectedPatientInfo = {
  id: number;
  fullName: string;
  patientCode: string;
  dob: string;
  gender: string;
  phone: string;
  cccd: string;
  address: string;
  avatar: string | null;
  appointmentId?: number;
  appointmentCode?: string | null;
  bookingDate?: string;
  bookingTime?: string;
  visitStatus?: string;
  canOrderLab: boolean;
  blockReason: string | null;
};

export default function TestOrdersPage() {
  const [orders, setOrders] = useState<TestOrderItem[]>([]);
  const [ordersReloadTick, setOrdersReloadTick] = useState(0);
  const [loadedOrdersTick, setLoadedOrdersTick] = useState(-1);
  const [doctorInfo, setDoctorInfo] = useState<DoctorHeaderInfo | null>(null);
  const [successBanner, setSuccessBanner] = useState("");

  // Main UI States
  const [isCreating, setIsCreating] = useState(false);

  // Search local orders
  const [orderSearch, setOrderSearch] = useState("");
  const [genderFilter, setGenderFilter] = useState("all");
  const [dateFilter, setDateFilter] = useState("");
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(10);

  // Eligible patients selector state (matching /doctor/records/create)
  const [eligibleCandidates, setEligibleCandidates] = useState<EligibleTestCandidate[]>([]);
  const [eligibleReloadTick, setEligibleReloadTick] = useState(0);
  const [loadedEligibleTick, setLoadedEligibleTick] = useState(-1);
  const [eligibleError, setEligibleError] = useState("");
  const [candidateSearch, setCandidateSearch] = useState("");

  // Create Order Form State
  const [selectedPatient, setSelectedPatient] = useState<SelectedPatientInfo | null>(null);
  const [selectedTests, setSelectedTests] = useState<string[]>([]);
  const [priority, setPriority] = useState("normal");
  const [reason, setReason] = useState("");
  const [instructions, setInstructions] = useState("");
  const [submitError, setSubmitError] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [viewingOrder, setViewingOrder] = useState<TestOrderItem | null>(null);

  // Tải danh sách phiếu chỉ định
  useEffect(() => {
    let cancelled = false;
    const loadOrders = async () => {
      try {
        const res = await getTestOrders();
        if (cancelled) return;
        if (res.success && res.data) {
          setOrders(res.data);
          if (res.doctor) setDoctorInfo(res.doctor);
        }
      } finally {
        if (!cancelled) {
          setLoadedOrdersTick(ordersReloadTick);
        }
      }
    };
    loadOrders();
    return () => {
      cancelled = true;
    };
  }, [ordersReloadTick]);

  // Tải danh sách bệnh nhân sẵn sàng chỉ định xét nghiệm khi mở chế độ tạo phiếu
  useEffect(() => {
    if (!isCreating || selectedPatient) return;

    let cancelled = false;
    const loadEligible = async () => {
      try {
        const res = await getEligiblePatientsForTestOrder();
        if (cancelled) return;
        if (res.success && res.data) {
          setEligibleCandidates(res.data.candidates);
          setDoctorInfo(res.data.doctor);
          setEligibleError("");
        } else {
          setEligibleError(res.message || "Không thể tải danh sách bệnh nhân chờ chỉ định.");
        }
      } catch {
        if (!cancelled) {
          setEligibleError("Không thể tải danh sách bệnh nhân chờ chỉ định.");
        }
      } finally {
        if (!cancelled) {
          setLoadedEligibleTick(eligibleReloadTick);
        }
      }
    };

    loadEligible();
    return () => {
      cancelled = true;
    };
  }, [isCreating, selectedPatient, eligibleReloadTick]);

  const isLoadingOrders = loadedOrdersTick !== ordersReloadTick;
  const isLoadingEligible = isCreating && !selectedPatient && loadedEligibleTick !== eligibleReloadTick;

  const resetCreateForm = () => {
    setSelectedPatient(null);
    setSelectedTests([]);
    setPriority("normal");
    setReason("");
    setInstructions("");
    setSubmitError("");
    setCandidateSearch("");
  };

  const handleStartCreate = () => {
    resetCreateForm();
    setSuccessBanner("");
    setIsCreating(true);
    setEligibleReloadTick((tick) => tick + 1);
  };

  const handleCancelCreate = () => {
    resetCreateForm();
    setIsCreating(false);
  };

  const handleSelectCandidate = (candidate: EligibleTestCandidate) => {
    setSelectedPatient({
      id: candidate.patientId,
      fullName: candidate.patientName,
      patientCode: candidate.patientCode,
      dob: candidate.dob,
      gender: candidate.gender,
      phone: candidate.phone,
      cccd: candidate.cccd,
      address: candidate.address,
      avatar: candidate.avatar,
      appointmentId: candidate.appointmentId,
      appointmentCode: candidate.appointmentCode,
      bookingDate: candidate.bookingDate,
      bookingTime: candidate.bookingTime,
      visitStatus: candidate.status,
      canOrderLab: candidate.canSelect,
      blockReason: candidate.blockReason,
    });
    setSelectedTests([]);
    setPriority("normal");
    setInstructions("");
    setSubmitError("");
    const defaultReason =
      candidate.reason &&
      candidate.reason !== "Khám tổng quát" &&
      candidate.reason !== "Khám bệnh"
        ? candidate.reason
        : "";
    setReason(defaultReason);
  };

  const handleChangePatient = () => {
    setSelectedPatient(null);
    setSelectedTests([]);
    setReason("");
    setInstructions("");
    setSubmitError("");
    setEligibleReloadTick((tick) => tick + 1);
  };

  const handleToggleTest = (id: string) => {
    setSubmitError("");
    setSelectedTests((prev) =>
      prev.includes(id) ? prev.filter((t) => t !== id) : [...prev, id]
    );
  };

  const handleSaveOrder = async (status: "draft" | "ordered") => {
    if (isSubmitting) return;
    if (!selectedPatient) {
      setSubmitError("Vui lòng chọn bệnh nhân trước.");
      return;
    }
    if (selectedPatient.canOrderLab === false) {
      setSubmitError(
        selectedPatient.blockReason ||
          "Bệnh nhân hiện không có lượt khám hợp lệ với bạn để chỉ định xét nghiệm."
      );
      return;
    }
    if (selectedTests.length === 0) {
      setSubmitError("Vui lòng chọn ít nhất 1 xét nghiệm.");
      return;
    }
    if (!reason.trim()) {
      setSubmitError("Vui lòng nhập chẩn đoán sơ bộ / yêu cầu lâm sàng.");
      return;
    }

    setSubmitError("");
    setIsSubmitting(true);

    const testsData = selectedTests.map((id) => {
      const t = AVAILABLE_TESTS.find((item) => item.id === id);
      return { name: t?.name || "", price: t?.price || 0 };
    });
    const totalPrice = testsData.reduce((sum, t) => sum + t.price, 0);
    const testNames = testsData.map((t) => t.name);

    try {
      const res = await createTestOrder({
        patientId: selectedPatient.id,
        appointmentId: selectedPatient.appointmentId,
        testNames,
        tests: testsData,
        totalPrice,
        doctorName: "",
        priority,
        reason: reason.trim(),
        instructions: instructions.trim(),
        status,
      });

      if (res.success) {
        notifyNotificationsUpdated();
        const patientName = selectedPatient.fullName;
        resetCreateForm();
        setIsCreating(false);
        setCurrentPage(1);
        setOrdersReloadTick((tick) => tick + 1);
        setSuccessBanner(
          status === "draft"
            ? `Đã lưu bản nháp phiếu chỉ định xét nghiệm cho bệnh nhân ${patientName}.`
            : `Đã phát hành phiếu chỉ định xét nghiệm cho bệnh nhân ${patientName}.`
        );
      } else {
        setSubmitError(res.message || "Không thể tạo phiếu chỉ định.");
      }
    } catch {
      setSubmitError("Có lỗi xảy ra khi lưu phiếu chỉ định.");
    } finally {
      setIsSubmitting(false);
    }
  };

  // Filter local orders
  const filteredOrders = orders.filter((o) => {
    if (orderSearch.trim()) {
      const q = orderSearch.trim().toLowerCase();
      if (
        !o.patientName.toLowerCase().includes(q) &&
        !o.patientCode.toLowerCase().includes(q) &&
        !o.id.toLowerCase().includes(q)
      ) {
        return false;
      }
    }
    if (genderFilter !== "all" && o.gender !== genderFilter) {
      return false;
    }
    if (dateFilter) {
      if (o.dateFilterStr) {
        if (o.dateFilterStr !== dateFilter) return false;
      } else {
        try {
          const orderDate = o.date.split(" ")[0];
          const parts = orderDate.split(/[-/]/);
          if (parts.length >= 3) {
            const y = parts[2].length === 4 ? parts[2] : parts[0];
            const m = parts[1];
            const d = parts[2].length === 4 ? parts[0] : parts[2];
            const formattedOrderDate = `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
            if (formattedOrderDate !== dateFilter) return false;
          }
        } catch {
          // ignore malformed legacy date
        }
      }
    }
    return true;
  });

  const totalPages = Math.ceil(filteredOrders.length / itemsPerPage);
  const safeCurrentPage = totalPages > 0 ? Math.min(currentPage, totalPages) : 1;
  const paginatedOrders = filteredOrders.slice(
    (safeCurrentPage - 1) * itemsPerPage,
    safeCurrentPage * itemsPerPage
  );

  // Filter eligible candidates
  const normalizedCandidateSearch = candidateSearch.trim().toLowerCase();
  const filteredCandidates = eligibleCandidates.filter((candidate) => {
    if (!normalizedCandidateSearch) return true;
    return (
      candidate.patientName.toLowerCase().includes(normalizedCandidateSearch) ||
      candidate.patientCode.toLowerCase().includes(normalizedCandidateSearch) ||
      candidate.phone.toLowerCase().includes(normalizedCandidateSearch) ||
      candidate.appointmentCode.toLowerCase().includes(normalizedCandidateSearch)
    );
  });

  const selectedTotalPrice = selectedTests.reduce((sum, id) => {
    const t = AVAILABLE_TESTS.find((item) => item.id === id);
    return sum + (t?.price || 0);
  }, 0);

  const canSubmitOrder =
    !isSubmitting &&
    Boolean(selectedPatient) &&
    selectedPatient?.canOrderLab !== false &&
    selectedTests.length > 0 &&
    reason.trim().length > 0;

  return (
    <div className="min-h-screen flex bg-[#FAFAFA] font-sans text-gray-800">
      <DoctorSidebar activePage="test-orders" />

      <main className="flex-1 flex flex-col h-screen overflow-hidden">
        {/* TOP HEADER — luôn giữ cố định để không remount Sidebar/NotificationBell */}
        <header className="bg-white border-b border-gray-100 shrink-0 z-30 px-8 py-4 flex items-center justify-between sticky top-0">
          <div className="flex items-center gap-4">
            {isCreating && (
              <button
                type="button"
                onClick={handleCancelCreate}
                className="p-2 hover:bg-gray-50 rounded-full transition-colors text-gray-500"
                title="Quay lại danh sách phiếu chỉ định"
              >
                <ArrowLeft size={20} />
              </button>
            )}
            <div>
              <h1 className="text-xl font-bold text-gray-900 leading-none mb-1.5 flex items-center gap-2">
                {isCreating ? (
                  <>
                    Lập phiếu chỉ định xét nghiệm
                    {selectedPatient && (
                      <>
                        <span className="text-gray-300">|</span>
                        <span className="text-[#2563EB]">{selectedPatient.fullName}</span>
                      </>
                    )}
                  </>
                ) : (
                  <>
                    <FileSignature className="w-6 h-6 text-[#2563EB]" />
                    Chỉ định xét nghiệm
                  </>
                )}
              </h1>
              <div className="text-[13px] text-gray-500 flex items-center gap-1.5">
                <span>
                  {!isCreating
                    ? "Danh sách các phiếu xét nghiệm đã được chỉ định"
                    : !selectedPatient
                      ? "Chọn bệnh nhân đang khám, đã check-in hoặc vừa khám hôm nay để lập phiếu chỉ định"
                      : "Chọn danh mục xét nghiệm và điền đầy đủ yêu cầu lâm sàng bên dưới"}
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-3">
            {!isCreating && (
              <button
                type="button"
                onClick={handleStartCreate}
                className="flex items-center gap-2 px-5 py-2.5 bg-[#2563EB] text-white rounded-xl text-sm font-bold shadow-sm hover:bg-blue-700 transition-all"
              >
                <Plus size={18} /> Tạo chỉ định mới
              </button>
            )}
            {isCreating && selectedPatient && (
              <button
                type="button"
                onClick={handleChangePatient}
                className="hidden sm:inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-gray-700 bg-gray-50 hover:bg-gray-100 border border-gray-200 rounded-xl transition-colors"
              >
                <ArrowRightLeft size={14} /> Đổi bệnh nhân
              </button>
            )}
            <DoctorAccount
              fullName={doctorInfo?.name}
              specialty={doctorInfo?.specialty}
            />
          </div>
        </header>

        {/* CHẾ ĐỘ 1: DANH SÁCH PHIẾU CHỈ ĐỊNH */}
        {!isCreating ? (
          <div className="flex-1 overflow-y-auto p-8 custom-scrollbar">
            <div className="max-w-7xl mx-auto space-y-5">
              {successBanner && (
                <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-2xl px-5 py-3.5 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 text-sm font-semibold">
                    <CheckCircle2 size={18} className="text-emerald-600 shrink-0" />
                    <span>{successBanner}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSuccessBanner("")}
                    className="p-1 text-emerald-600 hover:bg-emerald-100 rounded-lg transition-colors"
                    aria-label="Đóng thông báo"
                  >
                    <X size={16} />
                  </button>
                </div>
              )}

              <div className="bg-white border border-gray-200 rounded-2xl shadow-sm flex flex-col overflow-hidden">
                {/* Filters */}
                <div className="p-4 border-b border-gray-100 flex flex-wrap items-center gap-4 bg-gray-50/50">
                  <div className="relative flex-1 min-w-[260px]">
                    <Search className="w-5 h-5 absolute left-4 top-1/2 -translate-y-1/2 text-gray-400" />
                    <input
                      type="text"
                      placeholder="Tìm theo tên BN, mã BN, mã phiếu..."
                      className="w-full pl-11 pr-4 py-2.5 bg-white border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all font-medium"
                      value={orderSearch}
                      onChange={(e) => {
                        setOrderSearch(e.target.value);
                        setCurrentPage(1);
                      }}
                    />
                  </div>

                  <select
                    className="py-2.5 px-4 bg-white border border-gray-200 rounded-xl text-sm font-medium focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 text-gray-700 min-w-[150px]"
                    value={genderFilter}
                    onChange={(e) => {
                      setGenderFilter(e.target.value);
                      setCurrentPage(1);
                    }}
                  >
                    <option value="all">Giới tính (Tất cả)</option>
                    <option value="Nam">Nam</option>
                    <option value="Nữ">Nữ</option>
                  </select>

                  <div className="flex items-center gap-2 bg-white border border-gray-200 rounded-xl px-4 py-2.5">
                    <span className="text-sm font-medium text-gray-500 whitespace-nowrap">Ngày chỉ định:</span>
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
                  <table className="w-full text-left border-collapse min-w-[980px]">
                    <thead className="bg-gray-50/80">
                      <tr className="border-b border-gray-200 text-gray-500 text-xs uppercase tracking-wider">
                        <th className="px-6 py-4 font-bold text-gray-700 whitespace-nowrap w-16">STT</th>
                        <th className="px-6 py-4 font-bold text-gray-700 whitespace-nowrap min-w-[200px]">Bệnh nhân</th>
                        <th className="px-6 py-4 font-bold text-gray-700 whitespace-nowrap">Mã hồ sơ / Phiếu</th>
                        <th className="px-6 py-4 font-bold text-gray-700 whitespace-nowrap text-center">Ngày sinh</th>
                        <th className="px-6 py-4 font-bold text-gray-700 whitespace-nowrap text-center">Giới tính</th>
                        <th className="px-6 py-4 font-bold text-gray-700 whitespace-nowrap">SĐT</th>
                        <th className="px-6 py-4 font-bold text-gray-700 whitespace-nowrap">Ngày chỉ định</th>
                        <th className="px-6 py-4 font-bold text-gray-700 whitespace-nowrap text-center">Trạng thái</th>
                        <th className="px-6 py-4 font-bold text-gray-700 whitespace-nowrap text-right">Thao tác</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {isLoadingOrders ? (
                        <tr>
                          <td colSpan={9} className="px-6 py-16 text-center text-gray-500 bg-gray-50/50">
                            <div className="flex flex-col items-center">
                              <div className="w-8 h-8 border-4 border-blue-200 border-t-blue-600 rounded-full animate-spin mb-3"></div>
                              Đang tải danh sách phiếu...
                            </div>
                          </td>
                        </tr>
                      ) : paginatedOrders.length > 0 ? (
                        paginatedOrders.map((order, index) => {
                          const statusCfg =
                            STATUS_CONFIG[order.status as keyof typeof STATUS_CONFIG] ||
                            STATUS_CONFIG.ordered;
                          return (
                            <tr key={order.id} className="hover:bg-blue-50/50 transition-colors group">
                              <td className="px-6 py-4 text-sm text-gray-500 font-medium">
                                {(safeCurrentPage - 1) * itemsPerPage + index + 1}
                              </td>
                              <td className="px-6 py-4">
                                <div className="flex items-center gap-3">
                                  <PatientAvatar fullName={order.patientName} size="base" />
                                  <div>
                                    <div className="font-bold text-gray-900 group-hover:text-blue-700 transition-colors">
                                      {order.patientName}
                                    </div>
                                  </div>
                                </div>
                              </td>
                              <td className="px-6 py-4">
                                <div className="text-sm font-bold text-gray-800">{order.patientCode}</div>
                                <div className="text-xs font-semibold text-[#2563EB] mt-0.5">{order.id}</div>
                              </td>
                              <td className="px-6 py-4 text-sm text-gray-600 text-center font-medium">
                                {order.dob}
                              </td>
                              <td className="px-6 py-4 text-center">
                                <span
                                  className={`inline-flex items-center px-2.5 py-1 rounded-md text-xs font-bold ${
                                    order.gender === "Nam"
                                      ? "bg-blue-50 text-blue-600 border border-blue-100"
                                      : order.gender === "Nữ"
                                        ? "bg-pink-50 text-pink-600 border border-pink-100"
                                        : "bg-gray-50 text-gray-600 border border-gray-200"
                                  }`}
                                >
                                  {order.gender}
                                </span>
                              </td>
                              <td className="px-6 py-4 text-sm font-medium text-gray-700">
                                {order.phone}
                              </td>
                              <td className="px-6 py-4 whitespace-nowrap">
                                <div className="text-sm font-bold text-gray-900 mb-0.5 flex items-center gap-1.5">
                                  <Clock className="w-4 h-4 text-gray-400" /> {order.time} · {order.dateOnly}
                                </div>
                                <div className="text-xs text-gray-500 flex items-center gap-1">
                                  <FileText className="w-3 h-3" /> {order.tests.length} dịch vụ
                                </div>
                              </td>
                              <td className="px-6 py-4 text-center whitespace-nowrap">
                                <span className={`px-2.5 py-1 text-xs font-bold rounded-md border inline-block ${statusCfg.color}`}>
                                  {statusCfg.label}
                                </span>
                              </td>
                              <td className="px-6 py-4 text-right whitespace-nowrap">
                                <button
                                  type="button"
                                  onClick={() => setViewingOrder(order)}
                                  className="px-4 py-2 bg-white text-blue-600 hover:bg-blue-50 font-bold text-sm rounded-xl transition-all shadow-sm border border-blue-200 inline-flex items-center justify-center gap-1.5 ml-auto min-w-[130px]"
                                >
                                  <Eye className="w-4 h-4" /> Xem chi tiết
                                </button>
                              </td>
                            </tr>
                          );
                        })
                      ) : (
                        <tr>
                          <td colSpan={9} className="px-6 py-16 text-center text-gray-500 bg-gray-50/50">
                            <div className="flex flex-col items-center">
                              <FileSignature className="w-12 h-12 text-gray-300 mb-3" />
                              <div className="text-gray-500">Chưa có phiếu chỉ định nào hoặc không tìm thấy kết quả.</div>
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
        ) : !selectedPatient ? (
          /* CHẾ ĐỘ 2A: CHỌN BỆNH NHÂN NGAY TRONG TRANG CHỈ ĐỊNH (ĐỒNG BỘ VỚI /doctor/records/create) */
          <div className="flex-1 overflow-y-auto px-8 py-8 custom-scrollbar">
            <div className="max-w-4xl mx-auto space-y-6">
              <div className="bg-white rounded-2xl border border-gray-200 shadow-sm overflow-hidden">
                <div className="px-6 py-4 border-b border-gray-100 bg-gray-50/50 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <Users size={18} className="text-[#2563EB]" />
                    <div>
                      <h2 className="font-bold text-gray-900 text-[15px]">Chọn bệnh nhân để chỉ định xét nghiệm</h2>
                      <p className="text-xs text-gray-500">
                        Hiển thị các bệnh nhân đang khám, đã check-in hoặc vừa khám hôm nay chưa thanh toán của bạn.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setEligibleReloadTick((tick) => tick + 1)}
                    disabled={isLoadingEligible}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-white border border-gray-200 rounded-xl text-xs font-bold text-gray-700 hover:bg-gray-50 transition-colors disabled:opacity-50"
                  >
                    <RefreshCw size={14} className={isLoadingEligible ? "animate-spin" : ""} /> Làm mới
                  </button>
                </div>

                <div className="p-6 space-y-4">
                  <div className="relative">
                    <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400" size={16} />
                    <input
                      type="text"
                      value={candidateSearch}
                      onChange={(e) => setCandidateSearch(e.target.value)}
                      placeholder="Tìm theo tên bệnh nhân, mã BN, số điện thoại hoặc mã lịch hẹn..."
                      className="w-full pl-10 pr-4 py-2.5 bg-white border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                    />
                  </div>

                  {eligibleError && (
                    <div className="bg-red-50 border border-red-200 text-red-700 rounded-xl p-4 text-sm font-medium flex items-center gap-2">
                      <AlertTriangle size={16} className="shrink-0" />
                      <span>{eligibleError}</span>
                    </div>
                  )}

                  {isLoadingEligible ? (
                    <div className="py-16 flex flex-col items-center justify-center text-gray-400 gap-3">
                      <div className="w-8 h-8 border-4 border-[#2563EB] border-t-transparent rounded-full animate-spin"></div>
                      <p className="text-sm">Đang tải danh sách bệnh nhân sẵn sàng chỉ định...</p>
                    </div>
                  ) : filteredCandidates.length > 0 ? (
                    <div className="divide-y divide-gray-100 border border-gray-100 rounded-xl overflow-hidden">
                      {filteredCandidates.map((candidate) => (
                        <div
                          key={candidate.appointmentId}
                          className="p-4 bg-white hover:bg-blue-50/30 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                        >
                          <div className="flex items-start gap-3.5 min-w-0">
                            <PatientAvatar fullName={candidate.patientName} size="sm" />
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <p className="font-bold text-gray-900 text-sm">{candidate.patientName}</p>
                                <span className="px-2 py-0.5 rounded bg-gray-100 text-gray-600 text-[11px] font-bold">
                                  {candidate.patientCode}
                                </span>
                                <span
                                  className={`px-2 py-0.5 rounded-full text-[11px] font-bold border ${
                                    candidate.status === "Đang khám"
                                      ? "bg-purple-50 text-purple-700 border-purple-100"
                                      : candidate.status.startsWith("Đã khám")
                                        ? "bg-emerald-50 text-emerald-700 border-emerald-100"
                                        : "bg-blue-50 text-blue-700 border-blue-100"
                                  }`}
                                >
                                  {candidate.status}
                                </span>
                              </div>
                              <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-gray-500">
                                <span className="inline-flex items-center gap-1">
                                  <Clock size={12} className="text-gray-400" /> {candidate.bookingTime} ({candidate.bookingDate})
                                </span>
                                <span>
                                  Mã lịch: <strong className="text-gray-700">{candidate.appointmentCode}</strong>
                                </span>
                                <span>SĐT: {candidate.phone}</span>
                              </div>
                              <p className="mt-1 text-xs text-gray-600 line-clamp-1">
                                <span className="font-semibold text-gray-700">Lý do khám:</span> {candidate.reason}
                              </p>
                              {!candidate.canSelect && candidate.blockReason && (
                                <p className="mt-1.5 text-xs text-red-600 font-medium flex items-center gap-1">
                                  <AlertTriangle size={13} className="shrink-0" />
                                  <span>{candidate.blockReason}</span>
                                </p>
                              )}
                            </div>
                          </div>

                          <div className="shrink-0">
                            {candidate.canSelect ? (
                              <button
                                type="button"
                                onClick={() => handleSelectCandidate(candidate)}
                                className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#2563EB] text-white rounded-xl text-xs font-bold shadow-sm hover:bg-blue-700 transition-colors"
                              >
                                <Stethoscope size={14} /> Chọn chỉ định
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled
                                title={candidate.blockReason || "Không thể chọn bệnh nhân này lúc này"}
                                className="inline-flex items-center gap-1.5 px-4 py-2 bg-gray-100 text-gray-400 border border-gray-200 rounded-xl text-xs font-bold cursor-not-allowed"
                              >
                                <Stethoscope size={14} /> Đang khám BS khác
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="py-14 px-6 text-center bg-gray-50/60 rounded-xl border border-dashed border-gray-200">
                      <Users size={40} className="mx-auto text-gray-300 mb-3" />
                      <h3 className="text-base font-bold text-gray-900 mb-1">
                        {candidateSearch.trim()
                          ? "Không tìm thấy bệnh nhân phù hợp"
                          : "Hiện chưa có bệnh nhân nào sẵn sàng chỉ định xét nghiệm"}
                      </h3>
                      <p className="text-sm text-gray-500 max-w-md mx-auto mb-5">
                        {candidateSearch.trim()
                          ? "Thử tìm kiếm với từ khóa khác hoặc xóa bộ lọc hiện tại."
                          : "Chỉ những bệnh nhân đã check-in, đang khám hoặc vừa hoàn tất khám hôm nay (chưa thanh toán) với bạn mới có thể lập phiếu chỉ định."}
                      </p>
                      <div className="flex flex-wrap items-center justify-center gap-3">
                        <Link
                          href="/doctor/today-appointments"
                          className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#2563EB] text-white rounded-xl text-xs font-bold hover:bg-blue-700 transition-colors shadow-sm"
                        >
                          <CalendarCheck size={14} /> Xem lịch hẹn hôm nay
                        </Link>
                        <button
                          type="button"
                          onClick={handleCancelCreate}
                          className="inline-flex items-center gap-1.5 px-4 py-2 bg-white border border-gray-200 text-gray-700 rounded-xl text-xs font-bold hover:bg-gray-50 transition-colors"
                        >
                          Về danh sách phiếu chỉ định
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        ) : (
          /* CHẾ ĐỘ 2B: FORM LẬP PHIẾU CHỈ ĐỊNH XÉT NGHIỆM */
          <>
            <div className="flex-1 overflow-y-auto px-8 py-8 pb-28 custom-scrollbar">
              <div className="max-w-6xl mx-auto space-y-6">
                {selectedPatient.canOrderLab === false && (
                  <div className="bg-red-50 border border-red-200 text-red-700 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-start gap-3">
                      <AlertTriangle size={20} className="shrink-0 mt-0.5 text-red-600" />
                      <div>
                        <p className="font-bold text-sm">Không thể chỉ định xét nghiệm cho bệnh nhân này lúc này</p>
                        <p className="text-sm mt-1">
                          {selectedPatient.blockReason ||
                            "Bệnh nhân hiện không có lượt khám hợp lệ với bạn để chỉ định xét nghiệm."}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={handleChangePatient}
                      className="shrink-0 px-4 py-2 bg-white border border-red-200 text-red-700 rounded-xl text-xs font-bold hover:bg-red-100/60 transition-colors"
                    >
                      Chọn bệnh nhân khác
                    </button>
                  </div>
                )}

                {submitError && (
                  <div className="bg-red-50 border border-red-200 text-red-700 rounded-2xl p-4 flex items-center gap-3 text-sm font-semibold">
                    <AlertTriangle size={18} className="shrink-0 text-red-600" />
                    <span>{submitError}</span>
                  </div>
                )}

                <div className="bg-white rounded-2xl shadow-sm border border-gray-200 overflow-hidden">
                  <div className="p-6 sm:p-8 grid grid-cols-1 lg:grid-cols-2 gap-8">
                    {/* Left Col: Patient & Test Selection */}
                    <div className="space-y-6">
                      {/* Patient Info Card */}
                      <div className="bg-white border border-gray-200 rounded-2xl shadow-sm overflow-hidden">
                        <div className="px-5 py-3.5 border-b border-gray-100 bg-gray-50/50 flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <User className="w-4 h-4 text-[#2563EB]" />
                            <h3 className="text-sm font-bold text-gray-900">1. Thông tin bệnh nhân</h3>
                          </div>
                          {selectedPatient.appointmentCode && (
                            <div className="flex items-center gap-1.5 text-xs">
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-blue-50 text-[#2563EB] font-bold">
                                <CalendarCheck size={12} /> {selectedPatient.appointmentCode}
                              </span>
                              {selectedPatient.bookingTime && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-gray-100 text-gray-700 font-semibold">
                                  <Clock size={12} /> {selectedPatient.bookingTime}
                                </span>
                              )}
                            </div>
                          )}
                        </div>

                        <div className="p-5 flex items-start gap-4">
                          <PatientAvatar fullName={selectedPatient.fullName} size="sm" className="h-14 w-14 text-lg" />
                          <div className="flex-1 min-w-0">
                            <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                              <h4 className="text-base font-black text-gray-900 leading-none">
                                {selectedPatient.fullName}
                              </h4>
                              <span className="px-2.5 py-0.5 bg-blue-50 border border-blue-100 text-[#2563EB] text-xs font-bold rounded">
                                {selectedPatient.gender === "Nam" ? "♂" : "♀"} {selectedPatient.patientCode}
                              </span>
                            </div>
                            <div className="grid grid-cols-2 gap-y-1.5 gap-x-4 text-xs text-gray-600 mt-2">
                              <div>
                                Ngày sinh: <span className="font-bold text-gray-900">{selectedPatient.dob}</span>
                              </div>
                              <div>
                                SĐT: <span className="font-bold text-gray-900">{selectedPatient.phone}</span>
                              </div>
                              <div>
                                Giới tính: <span className="font-bold text-gray-900">{selectedPatient.gender}</span>
                              </div>
                              <div>
                                CCCD: <span className="font-bold text-gray-900">{selectedPatient.cccd}</span>
                              </div>
                              <div className="col-span-2 truncate" title={selectedPatient.address}>
                                Địa chỉ: <span className="font-bold text-gray-900">{selectedPatient.address}</span>
                              </div>
                            </div>
                          </div>
                        </div>
                      </div>

                      {/* Test Selection */}
                      <div>
                        <div className="flex justify-between items-center mb-3">
                          <label className="block text-sm font-bold text-gray-900">
                            2. Danh mục xét nghiệm <span className="text-red-500">*</span>
                          </label>
                          <span className="text-xs font-bold bg-blue-50 text-[#2563EB] px-3 py-1 rounded-full border border-blue-100">
                            Đã chọn {selectedTests.length}
                          </span>
                        </div>

                        <div className="border border-gray-200 rounded-2xl overflow-hidden bg-gray-50 max-h-[380px] overflow-y-auto custom-scrollbar">
                          <div className="divide-y divide-gray-200">
                            {AVAILABLE_TESTS.map((test) => {
                              const isChecked = selectedTests.includes(test.id);
                              return (
                                <button
                                  type="button"
                                  key={test.id}
                                  onClick={() => handleToggleTest(test.id)}
                                  className={`w-full text-left flex items-start gap-4 p-4 cursor-pointer transition-colors ${
                                    isChecked ? "bg-blue-50/80 hover:bg-blue-50" : "bg-white hover:bg-gray-50"
                                  }`}
                                >
                                  <div className="shrink-0 mt-0.5">
                                    <div
                                      className={`w-5 h-5 rounded border flex items-center justify-center transition-colors ${
                                        isChecked ? "bg-[#2563EB] border-[#2563EB]" : "border-gray-300"
                                      }`}
                                    >
                                      {isChecked && <Check size={14} className="text-white" />}
                                    </div>
                                  </div>
                                  <div className="flex-1 min-w-0">
                                    <p className={`font-bold text-sm ${isChecked ? "text-blue-900" : "text-gray-900"}`}>
                                      {test.name}
                                    </p>
                                    <span className="inline-block mt-1 px-2 py-0.5 bg-gray-100 rounded text-[11px] text-gray-700 font-semibold">
                                      {test.type}
                                    </span>
                                  </div>
                                  <div className="font-bold text-sm text-gray-900 shrink-0">
                                    {test.price.toLocaleString()}đ
                                  </div>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Right Col: Details & Summary */}
                    <div className="space-y-6 bg-gray-50/80 p-6 rounded-2xl border border-gray-200">
                      <div>
                        <label className="block text-sm font-bold text-gray-900 mb-3">Mức độ ưu tiên</label>
                        <div className="grid grid-cols-3 gap-3">
                          {(["normal", "urgent", "emergency"] as const).map((type) => (
                            <button
                              type="button"
                              key={type}
                              onClick={() => setPriority(type)}
                              className={`border p-3 rounded-xl cursor-pointer text-center font-bold text-sm transition-all shadow-sm ${
                                priority === type
                                  ? type === "normal"
                                    ? "border-blue-500 bg-blue-50 text-blue-800 ring-2 ring-blue-500/20"
                                    : type === "urgent"
                                      ? "border-amber-500 bg-amber-50 text-amber-800 ring-2 ring-amber-500/20"
                                      : "border-red-500 bg-red-50 text-red-800 ring-2 ring-red-500/20"
                                  : "border-gray-200 bg-white text-gray-700 hover:border-gray-300 hover:bg-gray-50"
                              }`}
                            >
                              {type === "normal"
                                ? "Bình thường"
                                : type === "urgent"
                                  ? "Ưu tiên (Nhanh)"
                                  : "Khẩn cấp"}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div>
                        <label className="block text-sm font-bold text-gray-900 mb-2">
                          Chẩn đoán sơ bộ / Yêu cầu lâm sàng <span className="text-red-500">*</span>
                        </label>
                        <textarea
                          rows={3}
                          className="w-full p-3.5 bg-white border border-gray-300 rounded-xl text-sm font-medium focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all resize-none text-gray-900 placeholder-gray-400"
                          placeholder="VD: Bệnh nhân sốt cao 3 ngày, nghi ngờ sốt xuất huyết..."
                          value={reason}
                          onChange={(e) => {
                            setReason(e.target.value);
                            if (submitError) setSubmitError("");
                          }}
                        />
                      </div>

                      <div>
                        <label className="block text-sm font-bold text-gray-900 mb-2">
                          Ghi chú cho bộ phận Xét nghiệm (Tùy chọn)
                        </label>
                        <textarea
                          rows={2}
                          className="w-full p-3.5 bg-white border border-gray-300 rounded-xl text-sm font-medium focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all resize-none text-gray-900 placeholder-gray-400"
                          placeholder="VD: Chú ý lấy ven khó..."
                          value={instructions}
                          onChange={(e) => setInstructions(e.target.value)}
                        />
                      </div>

                      {/* TẠM TÍNH CHI PHÍ */}
                      <div className="bg-white border border-blue-100 rounded-xl p-5 shadow-sm relative overflow-hidden">
                        <div className="absolute top-0 right-0 w-24 h-24 bg-blue-50 rounded-bl-full -z-0"></div>
                        <h4 className="font-bold text-gray-900 mb-4 flex items-center gap-2 relative z-10">
                          <CreditCard size={18} className="text-[#2563EB]" /> Tạm tính chi phí
                        </h4>
                        <div className="space-y-2.5 mb-4 relative z-10">
                          {selectedTests.map((id) => {
                            const t = AVAILABLE_TESTS.find((item) => item.id === id);
                            if (!t) return null;
                            return (
                              <div key={t.id} className="flex justify-between text-sm items-center">
                                <span className="text-gray-600 line-clamp-1 mr-4 font-medium flex items-center gap-2">
                                  <span className="w-1.5 h-1.5 rounded-full bg-blue-400 shrink-0"></span>
                                  {t.name}
                                </span>
                                <span className="font-bold text-gray-900 shrink-0">
                                  {t.price.toLocaleString()}đ
                                </span>
                              </div>
                            );
                          })}
                          {selectedTests.length === 0 && (
                            <div className="text-sm text-gray-400 italic text-center py-4">
                              Chưa chọn dịch vụ nào
                            </div>
                          )}
                        </div>
                        <div className="flex justify-between items-center pt-4 border-t border-gray-200 border-dashed relative z-10">
                          <span className="font-bold text-gray-500 uppercase text-xs tracking-wider">Tổng cộng</span>
                          <span className="text-2xl font-black text-[#2563EB]">
                            {selectedTotalPrice.toLocaleString()}đ
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* BOTTOM FIXED ACTION BAR (đồng bộ với /doctor/records/create) */}
            <div className="bg-white border-t border-gray-100 px-8 py-4 shrink-0 flex items-center justify-between z-20">
              <button
                type="button"
                onClick={handleCancelCreate}
                className="flex items-center gap-2 px-5 py-2.5 text-[13px] font-bold text-gray-600 bg-white border border-gray-200 rounded-xl hover:bg-gray-50 transition-colors"
              >
                <X size={16} /> Hủy bỏ
              </button>

              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => handleSaveOrder("draft")}
                  disabled={!canSubmitOrder}
                  className="flex items-center gap-1.5 px-5 py-2.5 bg-white border border-[#2563EB] rounded-xl text-[13px] font-bold text-[#2563EB] hover:bg-blue-50 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <Save size={16} /> Lưu nháp
                </button>
                <button
                  type="button"
                  onClick={() => handleSaveOrder("ordered")}
                  disabled={!canSubmitOrder}
                  className="flex items-center gap-1.5 px-8 py-2.5 bg-[#2563EB] text-white rounded-xl shadow-md text-[13px] font-bold hover:bg-blue-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {isSubmitting ? (
                    <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
                  ) : (
                    <Save size={16} />
                  )}
                  {isSubmitting ? "Đang lưu..." : "Xác nhận & Phát hành phiếu"}
                </button>
              </div>
            </div>
          </>
        )}
      </main>

      {/* VIEW ORDER MODAL */}
      {viewingOrder && (() => {
        const viewStatusCfg =
          STATUS_CONFIG[viewingOrder.status as keyof typeof STATUS_CONFIG] ||
          STATUS_CONFIG.ordered;
        return (
          <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-6 animate-in fade-in duration-200">
            <div className="bg-white w-full max-w-4xl rounded-2xl shadow-xl overflow-hidden flex flex-col max-h-[90vh] animate-in zoom-in-95 duration-200">
              {/* Header */}
              <div className="px-6 py-4 border-b border-gray-100 flex justify-between items-center bg-gray-50/80">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 bg-emerald-100 text-emerald-600 rounded-xl flex items-center justify-center">
                    <FileText size={20} />
                  </div>
                  <div>
                    <h3 className="text-xl font-black text-gray-900">Chi tiết Phiếu chỉ định</h3>
                    <p className="text-sm text-gray-500 font-medium">Mã phiếu: {viewingOrder.id}</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setViewingOrder(null)}
                  className="p-2 hover:bg-gray-200 rounded-lg transition-colors"
                >
                  <X size={20} className="text-gray-500" />
                </button>
              </div>

              {/* Body */}
              <div className="p-6 overflow-y-auto flex-1 space-y-6">
                {/* Info Section */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  {/* Patient Info */}
                  <div className="bg-white border border-gray-200 rounded-2xl p-5 shadow-sm">
                    <h4 className="text-xs font-bold text-gray-500 uppercase tracking-wider mb-4 border-b pb-2">
                      Thông tin Bệnh nhân
                    </h4>
                    <div className="flex gap-4 items-center mb-4">
                      <PatientAvatar fullName={viewingOrder.patientName} size="sm" />
                      <div>
                        <p className="text-lg font-black text-gray-900">{viewingOrder.patientName}</p>
                        <p className="text-sm text-[#2563EB] font-bold">{viewingOrder.patientCode}</p>
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-y-2.5 text-sm">
                      <div>
                        <span className="text-gray-500">Ngày sinh:</span>{" "}
                        <span className="font-bold text-gray-900 ml-1">{viewingOrder.dob}</span>
                      </div>
                      <div>
                        <span className="text-gray-500">Giới tính:</span>{" "}
                        <span className="font-bold text-gray-900 ml-1">{viewingOrder.gender}</span>
                      </div>
                      <div>
                        <span className="text-gray-500">SĐT:</span>{" "}
                        <span className="font-bold text-gray-900 ml-1">{viewingOrder.phone}</span>
                      </div>
                      <div>
                        <span className="text-gray-500">CCCD:</span>{" "}
                        <span className="font-bold text-gray-900 ml-1">{viewingOrder.cccd}</span>
                      </div>
                      <div className="col-span-2">
                        <span className="text-gray-500">Địa chỉ:</span>{" "}
                        <span className="font-bold text-gray-900 ml-1">{viewingOrder.address}</span>
                      </div>
                    </div>
                  </div>

                  {/* Order Info */}
                  <div className="bg-white border border-gray-200 rounded-2xl p-5 shadow-sm">
                    <h4 className="text-xs font-bold text-gray-500 uppercase tracking-wider mb-4 border-b pb-2">
                      Thông tin Chỉ định
                    </h4>
                    <div className="space-y-3 text-sm">
                      <div className="flex justify-between items-center">
                        <span className="text-gray-500">Trạng thái:</span>
                        <span className={`px-2.5 py-1 rounded-full text-xs font-bold border ${viewStatusCfg.color}`}>
                          {viewStatusCfg.label}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-gray-500">Độ ưu tiên:</span>
                        <span
                          className={`font-bold ${
                            viewingOrder.priority === "emergency"
                              ? "text-red-600"
                              : viewingOrder.priority === "urgent"
                                ? "text-amber-600"
                                : "text-blue-600"
                          }`}
                        >
                          {viewingOrder.priority === "emergency"
                            ? "Khẩn cấp"
                            : viewingOrder.priority === "urgent"
                              ? "Ưu tiên"
                              : "Bình thường"}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-gray-500">Ngày chỉ định:</span>
                        <span className="font-bold text-gray-900">
                          {viewingOrder.time} · {viewingOrder.dateOnly}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-gray-500">Bác sĩ chỉ định:</span>
                        <span className="font-bold text-gray-900">BS. {viewingOrder.doctor}</span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Medical Details */}
                <div className="bg-blue-50/50 border border-blue-100 rounded-2xl p-5">
                  <h4 className="text-xs font-bold text-blue-800 uppercase tracking-wider mb-2">
                    Chẩn đoán / Yêu cầu
                  </h4>
                  <p className="text-sm text-gray-800 font-medium">
                    {viewingOrder.reason || "Không có ghi chú"}
                  </p>
                  {viewingOrder.instructions && (
                    <p className="text-xs text-gray-600 mt-2">
                      <span className="font-bold">Ghi chú cho XN:</span> {viewingOrder.instructions}
                    </p>
                  )}
                </div>

                {/* Test List */}
                <div>
                  <h4 className="text-xs font-bold text-gray-500 uppercase tracking-wider mb-3">
                    Danh mục Xét nghiệm
                  </h4>
                  <div className="border border-gray-200 rounded-xl overflow-hidden bg-white">
                    <table className="w-full text-left text-sm">
                      <thead className="bg-gray-50 border-b border-gray-200">
                        <tr>
                          <th className="px-4 py-3 font-bold text-gray-700">STT</th>
                          <th className="px-4 py-3 font-bold text-gray-700">Tên xét nghiệm</th>
                          <th className="px-4 py-3 font-bold text-gray-700 text-right">Thành tiền</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100">
                        {viewingOrder.tests.map((testName, idx) => {
                          const testItem = AVAILABLE_TESTS.find((t) => t.name === testName);
                          const priceStr = testItem ? testItem.price.toLocaleString() + "đ" : "-";
                          return (
                            <tr key={idx} className="hover:bg-gray-50">
                              <td className="px-4 py-3 text-gray-500 font-medium">{idx + 1}</td>
                              <td className="px-4 py-3 font-bold text-gray-900">{testName}</td>
                              <td className="px-4 py-3 font-bold text-gray-900 text-right">{priceStr}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                      <tfoot className="bg-gray-50/80 border-t border-gray-200">
                        <tr>
                          <td
                            colSpan={2}
                            className="px-4 py-4 text-right font-bold text-gray-600 uppercase text-xs tracking-wider"
                          >
                            Tổng cộng
                          </td>
                          <td className="px-4 py-4 text-right font-black text-[#2563EB] text-lg">
                            {viewingOrder.tests
                              .reduce((sum, testName) => {
                                const t = AVAILABLE_TESTS.find((item) => item.name === testName);
                                return sum + (t ? t.price : 0);
                              }, 0)
                              .toLocaleString()}
                            đ
                          </td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                </div>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
