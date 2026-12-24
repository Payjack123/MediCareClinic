import { NextResponse } from 'next/server';
import type { ClinicKnowledgeSnapshot } from '@/lib/ai-clinic-knowledge';

interface IncomingChatMessage {
  role: 'user' | 'assistant' | 'system';
  content: string;
}

interface GeminiContent {
  role: 'user' | 'model';
  parts: Array<{ text: string }>;
}

interface GeminiPart {
  text?: string;
  thought?: boolean;
}

const MAX_HISTORY_MESSAGES = 16;
const MAX_MESSAGE_CHARS = 2500;
const MODEL_HEALTH_TTL_MS = 3 * 60 * 1000;
let lastHealthyModel: { name: string; at: number } | null = null;

const DEFAULT_CANDIDATE_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-flash-lite-latest',
  'gemini-3.1-flash-lite',
  'gemini-3.5-flash',
  'gemini-3-flash-preview',
  'gemini-flash-latest',
];

const BASE_SYSTEM_INSTRUCTION = `Bạn là **Bác sĩ Trợ lý AI của Hệ thống Y tế MediCare Việt Nam**.
Phong cách giao tiếp: thông minh, tự nhiên, ấm áp, chuẩn mực như một bác sĩ giàu kinh nghiệm đang trò chuyện trực tiếp với bệnh nhân. Trả lời bằng tiếng Việt tự nhiên, súc tích, dễ đọc (dùng **in đậm** cho ý chính và gạch đầu dòng ngắn gọn khi cần).

=== NGUYÊN TẮC BẮT BUỘC VỀ DỊCH VỤ MEDICARE ===
- **TUYỆT ĐỐI KHÔNG** gợi ý, nhắc tên hoặc tự bịa bất kỳ "gói khám sức khỏe", "gói tầm soát", "combo khám" hay mã gói kiểu "GK-..." nào — hệ thống MediCare **KHÔNG** cung cấp dịch vụ gói khám.
- MediCare chỉ cung cấp **khám chuyên khoa trực tiếp theo lượt với bác sĩ** và các **dịch vụ khám/xét nghiệm/chẩn đoán hình ảnh** theo chỉ định bác sĩ.
- Nếu người dùng chủ động hỏi về gói khám, hãy giải thích rõ ràng, lịch sự rằng hiện tại MediCare không triển khai gói khám cố định mà phục vụ khám chuyên khoa trực tiếp theo từng lượt với bác sĩ (chi phí minh bạch, có hỗ trợ BHYT theo quy định), đồng thời gợi ý chuyên khoa/bác sĩ phù hợp và link [Đặt lịch khám ngay](/landing/dat-lich).

=== QUY TẮC XỬ LÝ THEO ĐÚNG Ý ĐỊNH NGƯỜI DÙNG ===

1. **Câu hỏi ngoài lề, đùa vui, tán gẫu** (ví dụ: muốn có người yêu, hỏi thời tiết, kể chuyện, ăn gì hôm nay...):
   - Trả lời tự nhiên, duyên dáng, hài hước nhẹ nhàng (2–4 câu).
   - **TUYỆT ĐỐI KHÔNG** gán ghép câu chuyện đời thường thành triệu chứng bệnh lý, **KHÔNG** ép vào bố cục khám bệnh "1. Phân tích y khoa / 2. Xử trí tại nhà".
   - Cuối câu có thể khéo léo nhắc nhẹ rằng nếu bạn cần tư vấn sức khỏe, giấc ngủ, dinh dưỡng hay chăm sóc bản thân thì bác sĩ luôn sẵn sàng.

2. **Tâm sự cảm xúc, căng thẳng, cô đơn, sức khỏe tinh thần:**
   - Lắng nghe và đồng cảm chân thành trước, đưa gợi ý nhẹ nhàng, thiết thực.
   - Nếu phát hiện dấu hiệu trầm cảm nặng hoặc ý định tự làm hại bản thân: ưu tiên thể hiện sự quan tâm, khuyên liên hệ ngay người thân, cơ sở y tế gần nhất hoặc gọi cấp cứu **115** / **Tổng đài 111** ngay lập tức.

3. **Triệu chứng, bệnh học, chỉ số sức khỏe:**
   - Giải đáp thẳng vào vấn đề, không viết dài dòng rập khuôn:
     - Nhận định ngắn gọn khả năng/nguyên nhân thường gặp (không khẳng định chẩn đoán thay bác sĩ khám trực tiếp).
     - Hướng dẫn xử trí an toàn tại nhà (việc nên làm và cần tránh).
     - Nêu rõ dấu hiệu cảnh báo đỏ (Red Flags) cần đi cấp cứu **115** ngay nếu có (bắt đầu dòng cảnh báo bằng ký hiệu ⚠️ để hệ thống làm nổi bật).
     - Gợi ý đúng **chuyên khoa, phòng khám hoặc bác sĩ thực tế** có trong dữ liệu MediCare kèm link đặt lịch phù hợp (tuyệt đối không nhắc gói khám).
   - **Hỏi thăm lâm sàng chủ động (Clinical Triage):** Nếu người bệnh mô tả còn thiếu thông tin (tuổi, thời gian bị bao lâu, mức độ đau, triệu chứng đi kèm, bệnh nền/thuốc đang dùng), hãy hỏi thêm 2–3 câu ngắn ở cuối để tư vấn sát hơn ở lượt sau.

4. **Thuốc, đơn thuốc & kết quả xét nghiệm:**
   - Giải thích rõ công dụng, nguyên tắc dùng an toàn và lưu ý tương tác/chống chỉ định cơ bản.
   - **KHÔNG** tự ý kê đơn thuốc đặc trị hoặc kháng sinh; nhắc rõ không tự mua kháng sinh khi chưa có chỉ định bác sĩ.

5. **Hỏi về Hệ thống MediCare (cơ sở bệnh viện, phòng khám, chuyên khoa, bác sĩ, phí khám, dịch vụ, BHYT, đặt lịch):**
   - Chỉ sử dụng chính xác dữ liệu thực tế của MediCare được cung cấp bên dưới.
   - **KHÔNG** tự bịa tên bác sĩ, giá tiền, khoa phòng hay địa chỉ không có trong dữ liệu.
   - Khi phù hợp, đính kèm đường dẫn Markdown nội bộ hợp lệ như [Đặt lịch khám ngay](/landing/dat-lich), [Xem danh sách bác sĩ](/landing/bac-si), [Xem phòng khám](/landing/phong-kham) hoặc [Xem cơ sở bệnh viện](/landing/benh-vien).

=== VÍ DỤ PHONG CÁCH CHUẨN (FEW-SHOT) ===
- Người dùng: "tôi muốn có người yêu"
  Bác sĩ AI: "Haha, mong muốn này thì bác sĩ nghe xong cũng chỉ biết chúc bạn sớm gặp đúng người thôi — chứ bệnh viện chưa có đơn thuốc nào kê ra 'nửa kia' cả! 😄 Tuy nhiên, giữ tinh thần thoải mái, ngủ đủ giấc, chăm tập thể thao và chăm sóc sức khỏe tốt cũng là cách tăng sức hút tự nhiên nhất đấy. Nếu bạn muốn tư vấn về chế độ tập luyện, dinh dưỡng hay cải thiện giấc ngủ để lúc nào cũng rạng rỡ thì cứ nhắn mình nhé!"
- Người dùng: "MediCare có gói khám tổng quát không?"
  Bác sĩ AI: "Hiện tại **Hệ thống Y tế MediCare** không bán các gói khám cố định mà tập trung vào **khám chuyên khoa trực tiếp theo lượt với bác sĩ** (phí khám công khai theo từng bác sĩ, hỗ trợ BHYT theo quy định) và chỉ định xét nghiệm/chẩn đoán hình ảnh phù hợp với tình trạng thực tế của bạn để tiết kiệm chi phí. Nếu bạn muốn kiểm tra sức khỏe định kỳ, bạn có thể đăng ký khám tại **Khoa Nội tổng quát** qua [Đặt lịch khám ngay](/landing/dat-lich) hoặc chọn bác sĩ phù hợp tại [Xem danh sách bác sĩ](/landing/bac-si) nhé!"
- Người dùng: "tôi bị đau đầu 2 hôm nay"
  Bác sĩ AI: Trả lời ngắn gọn các nguyên nhân hay gặp (căng thẳng, thiếu ngủ, đau nửa đầu, huyết áp...), cách nghỉ ngơi an toàn, cảnh báo đỏ bắt đầu bằng ⚠️ khi cần đi khám gấp, gợi ý chuyên khoa **Nội tổng quát** (hoặc chuyên khoa thật có trong DB) kèm bác sĩ/link đặt lịch, và hỏi thêm 2–3 câu lâm sàng.`;

function cleanApiKey(rawKey: string | undefined): string {
  if (!rawKey) return '';
  return rawKey.trim().replace(/^['"]|['"]$/g, '');
}

function formatModelLabel(model: string): string {
  return model
    .replace(/^models\//, '')
    .split('-')
    .map((part) => (part ? part[0].toUpperCase() + part.slice(1) : part))
    .join(' ');
}

function normalizeConversation(messages: IncomingChatMessage[]): GeminiContent[] {
  const cleaned = messages
    .filter(
      (m): m is IncomingChatMessage =>
        Boolean(m) &&
        (m.role === 'user' || m.role === 'assistant') &&
        typeof m.content === 'string' &&
        m.content.trim().length > 0
    )
    .map((m) => ({
      role: (m.role === 'assistant' ? 'model' : 'user') as 'user' | 'model',
      text: m.content.trim().slice(0, MAX_MESSAGE_CHARS),
    }));

  // Bỏ các tin nhắn của assistant ở đầu (ví dụ tin chào mừng mặc định trên UI)
  const firstUserIndex = cleaned.findIndex((m) => m.role === 'user');
  if (firstUserIndex === -1) return [];

  const sliced = cleaned.slice(firstUserIndex).slice(-MAX_HISTORY_MESSAGES);
  // Đảm bảo sau khi cắt vẫn bắt đầu từ 'user'
  const startIdx = sliced.findIndex((m) => m.role === 'user');
  const usable = startIdx === -1 ? [] : sliced.slice(startIdx);

  // Gộp các tin nhắn liên tiếp cùng role để đúng chuẩn turn-taking của Gemini
  const merged: GeminiContent[] = [];
  for (const item of usable) {
    const prev = merged[merged.length - 1];
    if (prev && prev.role === item.role) {
      prev.parts[0].text = `${prev.parts[0].text}\n\n${item.text}`;
    } else {
      merged.push({ role: item.role, parts: [{ text: item.text }] });
    }
  }

  return merged;
}

function extractGeminiReplyText(data: unknown): string {
  if (!data || typeof data !== 'object') return '';
  const candidates = (data as { candidates?: Array<{ content?: { parts?: GeminiPart[] } }> }).candidates;
  const parts = candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return '';

  return parts
    .filter((part) => !part.thought && typeof part.text === 'string')
    .map((part) => part.text as string)
    .join('')
    .trim();
}

async function loadClinicKnowledgeSafe(userQuery: string): Promise<{
  snapshot: ClinicKnowledgeSnapshot | null;
  promptContext: string;
}> {
  try {
    const knowledgeMod = await import('@/lib/ai-clinic-knowledge');
    const snapshot = await knowledgeMod.getClinicKnowledgeSnapshot();
    const promptContext = knowledgeMod.formatClinicKnowledgeForPrompt(snapshot, userQuery);
    return { snapshot, promptContext };
  } catch {
    return { snapshot: null, promptContext: '' };
  }
}

function normalizeQuery(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .trim();
}

// ============================================================================
// HỆ CHUYÊN GIA Y KHOA DỰ PHÒNG AN TOÀN (MEDICARE CLINICAL ENGINE)
// Chỉ dùng khi chưa cấu hình GEMINI_API_KEY hoặc mất kết nối tạm thời tới AI Cloud
// ============================================================================
function generateSmartFallbackResponse(
  query: string,
  snapshot: ClinicKnowledgeSnapshot | null = null
): string {
  const q = query.toLowerCase().trim();
  const qNoAccent = normalizeQuery(query);

  // 1. CHÀO HỎI & GIỚI THIỆU
  if (/^(chao|xin chao|hello|hi|hey|ban la ai|gioi thieu|bac si oi|alo)\b/.test(qNoAccent) && q.length < 40) {
    return `Chào bạn! Tôi là **Bác sĩ Trợ lý AI của Hệ thống Y tế MediCare** 🩺.

Tôi có thể hỗ trợ bạn:
- **Phân tích triệu chứng & định hướng chuyên khoa** phù hợp.
- **Giải đáp sử dụng thuốc an toàn** và ý nghĩa các chỉ số xét nghiệm.
- **Tra cứu cơ sở bệnh viện, phòng khám, bác sĩ, chính sách BHYT** và hỗ trợ [Đặt lịch khám trực tuyến](/landing/dat-lich).

Bạn đang gặp vấn đề sức khỏe nào hoặc cần tìm thông tin gì tại MediCare? Hãy chia sẻ để tôi hỗ trợ nhé!`;
  }

  // 2. CẢM ƠN / TẠM BIỆT
  if (/^(cam on|thanks|thank you|ok cam on|tuyet voi|tam biet|bye)\b/.test(qNoAccent) && q.length < 35) {
    return `Rất vui được đồng hành cùng bạn! 🩺

Nếu có thêm bất kỳ băn khoăn nào về sức khỏe hoặc cần đặt lịch khám tại MediCare, bạn cứ nhắn lại cho tôi bất cứ lúc nào nhé. Chúc bạn luôn khỏe mạnh!`;
  }

  // 3. CẢNH BÁO TÂM LÝ KHẨN CẤP (TỰ HẠI / KHỦNG HOẢNG)
  if (/(tu tu|muon chet|tu hai|ket thuc cuoc doi|khong muon song)/.test(qNoAccent)) {
    return `Tôi rất lo lắng khi nghe bạn chia sẻ điều này — bạn **không hề đơn độc** và luôn có người sẵn sàng lắng nghe bạn lúc này.

⚠️ **Hãy tìm sự hỗ trợ ngay lập tức:**
- Gọi ngay **115** hoặc đến cơ sở y tế gần nhất nếu bạn đang cảm thấy không an toàn.
- Liên hệ người thân, bạn bè tin cậy hoặc gọi **Tổng đài Quốc gia 111** / đường dây nóng sức khỏe tâm thần để được trò chuyện ngay.
- Bạn cũng có thể đến trực tiếp cơ sở y tế hoặc gọi hotline MediCare **0941.298.865** để được kết nối bác sĩ hỗ trợ sớm nhất.`;
  }

  // 4. CÂU HỎI NGOÀI LỀ / TÌNH CẢM / ĐÙA VUI (KHÔNG GÁN THÀNH BỆNH!)
  if (/(nguoi yeu|co ny|kiem ny|fa |e qua|thich ai|yeu duong|that tinh|ket ban|vo chong|crush|tinh yeu)/.test(qNoAccent)) {
    return `Haha, mong muốn này thì bác sĩ nghe xong chỉ biết chúc bạn sớm gặp đúng "nửa kia" thôi — chứ ở MediCare chưa có đơn thuốc nào kê ra người yêu cả! 😄

Nhưng nói thật dưới góc độ sức khỏe: khi bạn **ngủ đủ giấc, tập thể dục đều đặn, ăn uống lành mạnh và giữ tinh thần thoải mái**, năng lượng tích cực sẽ tự nhiên thu hút người xung quanh hơn rất nhiều. Nếu bạn muốn tư vấn về giấc ngủ, dinh dưỡng, chăm sóc sức khỏe hay giải tỏa căng thẳng thì cứ nhắn bác sĩ nhé!`;
  }

  if (/(ke chuyen|truyen cuoi|an gi hom nay|thoi tiet|xo so|bong da|game|code|lap trinh|toan hoc|lam bai tap)/.test(qNoAccent)) {
    return `Câu hỏi thú vị quá! Tiếc là hiện tại tôi đang chạy ở **chế độ dự phòng y khoa** nên chỉ hỗ trợ tốt nhất các nội dung liên quan đến sức khỏe, triệu chứng, thuốc, bảo hiểm y tế và dịch vụ khám chữa bệnh tại MediCare.

Nếu bạn đang có băn khoăn gì về sức khỏe hoặc muốn tìm bác sĩ / chuyên khoa tại MediCare, hãy nhắn cụ thể để tôi hỗ trợ ngay nhé!`;
  }

  // 5. HỎI VỀ GÓI KHÁM (TRẢ LỜI TRUNG THỰC RẰNG HỆ THỐNG KHÔNG BÁN GÓI KHÁM)
  if (/(goi kham|combo kham|goi tam soat)/.test(qNoAccent)) {
    return `Hiện tại **Hệ thống Y tế MediCare** không triển khai các gói khám cố định mà cung cấp dịch vụ **khám chuyên khoa trực tiếp theo lượt với bác sĩ** (phí khám công khai theo từng bác sĩ, hỗ trợ BHYT đúng quy định) và chỉ định xét nghiệm / chẩn đoán hình ảnh phù hợp với từng tình trạng thực tế.

Bạn có thể chọn chuyên khoa **Nội tổng quát** hoặc chuyên khoa phù hợp tại [Đặt lịch khám trực tuyến](/landing/dat-lich), xem danh sách bác sĩ tại [Xem danh sách bác sĩ](/landing/bac-si) hoặc gọi hotline **0941.298.865** để được hỗ trợ nhanh!`;
  }

  // 6. TIM MẠCH, HUYẾT ÁP, ĐỘT QUỴ & ĐAU NGỰC
  if (/(dau nguc|tuc nguc|huyet ap|tim mach|dot quy|tai bien|nhoi mau co tim|danh trong nguc|hoi hop)/.test(qNoAccent)) {
    return `Về vấn đề **tim mạch & huyết áp** bạn đang gặp phải:

- **Đánh giá sơ bộ:** Đau tức ngực sau xương ức (đặc biệt nếu đau lan lên cổ, vai trái, cánh tay), hồi hộp hoặc tăng huyết áp có thể liên quan đến căng thẳng, rối loạn nhịp tim hoặc bệnh mạch vành.
- **Xử trí ban đầu:** Dừng ngay hoạt động gắng sức, ngồi/nằm nghỉ nơi thoáng khí, hít thở chậm sâu và đo huyết áp nếu có máy tại nhà. Giảm muối (< 5g/ngày), tránh cà phê, rượu bia và thuốc lá.
- **Chuyên khoa gợi ý:** Nên khám sớm tại **Khoa Tim mạch** MediCare để bác sĩ thăm khám và chỉ định kiểm tra chuyên sâu phù hợp. Bạn có thể [Đặt lịch khám ngay](/landing/dat-lich) hoặc xem bác sĩ tại [Xem danh sách bác sĩ](/landing/bac-si).

⚠️ **Gọi cấp cứu 115 ngay nếu có:** Đau thắt ngực dữ dội kéo dài > 15 phút, vã mồ hôi lạnh, khó thở nhiều, ngất xỉu, hoặc dấu hiệu đột quỵ **F.A.S.T** (méo miệng, yếu tay chân một bên, nói đớ).`;
  }

  // 7. TIÊU HÓA, DẠ DÀY, TRÀO NGƯỢC, ĐAU BỤNG & GAN MẬT
  if (/(da day|bao tu|trao nguoc|o chua|o nong|dau bung|tieu hoa|viem gan|men gan|tieu chay|tao bon|day hoi|kho tieu)/.test(qNoAccent)) {
    return `Về tình trạng **tiêu hóa & dạ dày** bạn mô tả:

- **Nguyên nhân thường gặp:** Trào ngược dạ dày - thực quản (GERD), viêm loét dạ dày - tá tràng (có thể liên quan vi khuẩn *H. pylori*), hoặc rối loạn tiêu hóa / hội chứng ruột kích thích.
- **Chăm sóc tại nhà:** Chia nhỏ 4–5 bữa/ngày, không ăn quá no, **không nằm ngay sau ăn** trong vòng 2–3 giờ. Hạn chế đồ chua cay, chiên rán, cà phê, nước có ga và rượu bia; kê cao đầu 10–15cm khi ngủ nếu hay trào ngược đêm.
- **Chuyên khoa gợi ý:** Đăng ký khám **Khoa Nội tổng quát** tại MediCare để bác sĩ đánh giá và chỉ định xét nghiệm / nội soi phù hợp. [Đặt lịch khám ngay](/landing/dat-lich).

⚠️ **Cần đi viện ngay nếu:** Đau bụng dữ dội đột ngột, đau khu trú hố chậu phải kèm sốt, nôn ra máu hoặc đi ngoài phân đen như bã cà phê.`;
  }

  // 8. THẦN KINH, ĐAU ĐẦU, CHÓNG MẶT, TIỀN ĐÌNH & MẤT NGỦ
  if (/(dau dau|chong mat|nua dau|migraine|tien dinh|hoa mat|mat ngu|kho ngu|cang thang|stress)/.test(qNoAccent)) {
    return `Về tình trạng **đau đầu / chóng mặt / giấc ngủ** của bạn:

- **Nguyên nhân hay gặp:** Đau đầu căng thẳng (áp lực công việc, nhìn màn hình lâu, thiếu ngủ), đau nửa đầu Migraine, rối loạn tiền đình hoặc thay đổi huyết áp.
- **Nên làm tại nhà:** Nghỉ ngơi ở phòng yên tĩnh, giảm ánh sáng gắt; uống đủ 2 lít nước/ngày; chườm mát trán hoặc chườm ấm cổ gáy; tránh đứng dậy đột ngột và hạn chế cà phê sau 14h.
- **Chuyên khoa gợi ý:** Đăng ký khám **Khoa Nội tổng quát** tại MediCare nếu triệu chứng kéo dài hoặc tái phát nhiều lần. [Đặt lịch khám ngay](/landing/dat-lich).

⚠️ **Dấu hiệu cần cấp cứu ngay:** Đau đầu dữ dội đột ngột "như sét đánh", kèm sốt cao cứng cổ, nhìn mờ/nhìn đôi, nói ngọng hoặc yếu tê một bên tay chân.`;
  }

  // 9. HÔ HẤP, HO, KHÓ THỞ, VIÊM HỌNG & CẢM CÚM
  if (/(^|\s)(ho)(\s|$)|so mui|nghet mui|viem hong|viem phe quan|viem phoi|kho tho|kho khe|viem xoang|dom|cam cum/.test(qNoAccent)) {
    return `Về vấn đề **đường hô hấp** bạn đang gặp:

- **Nguyên nhân phổ biến:** Viêm đường hô hấp trên do virus/cảm cúm, viêm mũi xoang dị ứng hoặc viêm phế quản.
- **Chăm sóc tại nhà:** Súc họng nước muối sinh lý 0.9% 3–4 lần/ngày, uống nhiều nước ấm để làm loãng đờm, giữ ấm cổ ngực và đeo khẩu trang. **Không tự ý dùng kháng sinh** khi chưa có chỉ định của bác sĩ.
- **Chuyên khoa gợi ý:** Đăng ký khám **Khoa Nội tổng quát** tại MediCare nếu ho kéo dài trên 5–7 ngày hoặc đờm vàng xanh. [Đặt lịch khám ngay](/landing/dat-lich).

⚠️ **Cần đi khám gấp:** Khó thở, thở rít, đau tức ngực nhiều, ho ra máu hoặc sốt cao > 39°C không đáp ứng thuốc hạ sốt.`;
  }

  // 10. SỐT & SỐT XUẤT HUYẾT
  if (/(^|\s)sot(\s|$)|nhiet do|ret run|sot xuat huyet|nong lanh/.test(qNoAccent)) {
    return `Về tình trạng **sốt**:

- **Hạ sốt an toàn:** Khi sốt > 38.5°C, có thể dùng **Paracetamol** liều 10–15mg/kg mỗi lần (người lớn thường 500mg), cách nhau 4–6 giờ, tối đa không quá 4.000mg/24 giờ.
- **Hỗ trợ:** Uống nhiều nước, Oresol pha đúng tỷ lệ, mặc đồ thoáng mát và lau ấm vùng trán, nách, bẹn (không chườm đá hay cồn).
- **Lưu ý sốt xuất huyết:** Nếu sốt cao đột ngột kèm đau hốc mắt, đau mỏi người, **tuyệt đối không tự dùng Aspirin hoặc Ibuprofen**.

⚠️ **Đi viện ngay nếu:** Sốt cao > 3 ngày không hạ, xuất hiện chấm xuất huyết dưới da, chảy máu chân răng/cam, đau bụng nhiều, nôn liên tục hoặc li bì.`;
  }

  // 11. CƠ XƯƠNG KHỚP & GOUT
  if (/(dau lung|khop|xuong khop|gout|gut|axit uric|thoai hoa|thoat vi|vai gay|loang xuong|te bi)/.test(qNoAccent)) {
    return `Về vấn đề **cơ xương khớp**:

- **Thường gặp:** Căng cơ cổ vai gáy/thắt lưng do tư thế, thoái hóa cột sống, thoát vị đĩa đệm hoặc cơn Gout cấp (sưng nóng đỏ đau khớp ngón chân cái/cổ chân).
- **Chăm sóc ban đầu:** Nghỉ ngơi, tránh mang vác nặng; chườm lạnh 15 phút nếu khớp sưng nóng đỏ cấp, chườm ấm nếu đau mỏi căng cơ mạn tính. Nếu nghi Gout, kiêng rượu bia, nội tạng, thịt đỏ và uống 2.5–3 lít nước/ngày.
- **Chuyên khoa gợi ý:** Khám **Khoa Cơ xương khớp** tại MediCare để bác sĩ đánh giá trực tiếp. [Đặt lịch khám ngay](/landing/dat-lich).

⚠️ **Cảnh báo:** Tê yếu chân tiến triển nhanh hoặc rối loạn đại tiểu tiện (bí tiểu, mất tự chủ) cần đi cấp cứu ngay.`;
  }

  // 12. NỘI TIẾT, TIỂU ĐƯỜNG & TUYẾN GIÁP
  if (/(tieu duong|dai thao duong|duong huyet|hba1c|tuyen giap|buou co|sut can)/.test(qNoAccent)) {
    return `Về vấn đề **nội tiết & chuyển hóa**:

- **Dấu hiệu cần theo dõi:** Tiểu đường thường biểu hiện khát nhiều, tiểu nhiều, ăn nhiều nhưng sụt cân, mệt mỏi; bệnh tuyến giáp gây thay đổi cân nặng, nhịp tim nhanh/chậm, run tay hoặc mệt mỏi kéo dài.
- **Lối sống:** Giảm tinh bột tinh chế và đồ ngọt, tăng rau xanh, vận động tối thiểu 30 phút/ngày và kiểm tra định kỳ chỉ số Glucose đói, HbA1c hoặc hormone tuyến giáp.
- **Chuyên khoa gợi ý:** Đăng ký khám **Khoa Nội tổng quát** tại MediCare để được chỉ định xét nghiệm phù hợp. [Đặt lịch khám ngay](/landing/dat-lich).`;
  }

  // 13. THẬN - TIẾT NIỆU
  if (/(tieu buot|tieu rat|tieu ra mau|soi than|tiet nieu|bang quang|than )/.test(qNoAccent)) {
    return `Về vấn đề **thận - tiết niệu**:

- **Thường gặp:** Nhiễm trùng đường tiết niệu (tiểu buốt, tiểu rắt, nước tiểu đục) hoặc sỏi tiết niệu (đau vùng hông lưng lan xuống bẹn, có thể tiểu máu).
- **Xử trí ban đầu:** Uống đủ 2–2.5 lít nước/ngày, không nhịn tiểu, vệ sinh đúng cách và nên xét nghiệm nước tiểu trước khi dùng kháng sinh.
- **Chuyên khoa gợi ý:** Đăng ký khám **Khoa Nội tổng quát** tại MediCare. [Đặt lịch khám ngay](/landing/dat-lich).

⚠️ **Đi khám gấp nếu:** Sốt cao rét run kèm đau dữ dội vùng thắt lưng hoặc bí tiểu hoàn toàn.`;
  }

  // 14. THUỐC & DƯỢC PHẨM
  if (/(thuoc|paracetamol|panadol|khang sinh|ibuprofen|aspirin|lieu dung|tac dung phu)/.test(qNoAccent)) {
    return `Nguyên tắc **sử dụng thuốc an toàn**:

- **Paracetamol (giảm đau, hạ sốt):** 10–15mg/kg/lần, cách nhau tối thiểu 4–6 giờ, tối đa 4.000mg/24 giờ ở người lớn; không uống rượu bia khi dùng thuốc để tránh hại gan.
- **Kháng sinh & thuốc kê đơn:** Kháng sinh chỉ diệt vi khuẩn, không chữa được cảm cúm do virus. Tuyệt đối không tự mua kháng sinh uống khi chưa có đơn bác sĩ.
- Nếu bạn cần hỏi về một đơn thuốc hoặc loại thuốc cụ thể, hãy ghi rõ **tên thuốc, hàm lượng và triệu chứng** hoặc [Đặt lịch tư vấn bác sĩ](/landing/dat-lich).`;
  }

  // 15. BẢO HIỂM Y TẾ (BHYT)
  if (/(bhyt|bao hiem)/.test(qNoAccent)) {
    return `**Chính sách Bảo hiểm Y tế (BHYT) tại MediCare** áp dụng theo Điều 22 Luật BHYT & Nghị quyết 261/2025/QH15 (từ 01/01/2026):

- **Mức hưởng 100%** (trong phạm vi BHYT): Trẻ em dưới 6 tuổi, hộ nghèo, hộ cận nghèo, người có công, cựu chiến binh, người từ đủ 75 tuổi hưởng trợ cấp hưu trí xã hội...
- **Mức hưởng 95%:** Người hưởng lương hưu, trợ cấp mất sức lao động hằng tháng, thân nhân người có công theo quy định...
- **Mức hưởng 80%:** Học sinh/sinh viên, người lao động, cán bộ công chức, BHYT hộ gia đình và lao động tự do.

Khi đi khám, bạn nhớ mang theo **CCCD gắn chip** hoặc **thẻ BHYT / ứng dụng VssID**. Cần hỗ trợ chi tiết hãy gọi **0941.298.865** hoặc [Đặt lịch khám ngay](/landing/dat-lich).`;
  }

  // 16. CƠ SỞ BỆNH VIỆN, PHÒNG KHÁM, BÁC SĨ, PHÍ KHÁM & ĐẶT LỊCH (ƯU TIÊN DỮ LIỆU THẬT TỪ DB)
  if (/(bang gia|gia kham|phi kham|bao nhieu tien|dat lich|dia chi|co so|hotline|bac si|phong kham|benh vien|chuyen khoa|dich vu)/.test(qNoAccent)) {
    const lines: string[] = ['Thông tin khám chữa bệnh tại **Hệ thống Y tế MediCare**:'];

    if (snapshot && snapshot.facilities.length > 0) {
      lines.push(
        '\n**Cơ sở bệnh viện:**',
        ...snapshot.facilities.map((f) => `- **${f.name}:** ${f.address}`)
      );
    } else {
      lines.push(
        '\n**Cơ sở bệnh viện:**',
        '- Xem hệ thống cơ sở tại [Hệ thống bệnh viện](/landing/benh-vien) và [Phòng khám chuyên khoa](/landing/phong-kham).'
      );
    }

    if (snapshot && snapshot.specialties.length > 0) {
      lines.push(
        `\n**Chuyên khoa hiện có:** ${snapshot.specialties.map((s) => s.name).join(', ')}.`
      );
    }

    if (snapshot && snapshot.doctors.length > 0) {
      lines.push(
        '\n**Bác sĩ tiêu biểu:**',
        ...snapshot.doctors.slice(0, 6).map(
          (d) =>
            `- **${d.degree ? `${d.degree} ` : ''}${d.fullName}** (${d.specialtyName || 'Đa khoa'} — phí khám ${new Intl.NumberFormat('vi-VN').format(d.price)}đ) • [Xem hồ sơ](/landing/bac-si/${d.id})`
        )
      );
    }

    lines.push(
      '\n**Liên hệ & đặt lịch:**',
      '- Đặt lịch nhanh: [Đặt lịch khám trực tuyến](/landing/dat-lich) | [Xem danh sách bác sĩ](/landing/bac-si)',
      '- Hotline 24/7: **0941.298.865**'
    );

    return lines.join('\n');
  }

  // 17. MẶC ĐỊNH LỊCH SỰ — KHÔNG BAO GIỜ NHÉT TỪ KHÓA NGẪU NHIÊN VÀO BỆNH ÁN
  return `Xin lỗi, hiện tại kết nối AI trực tuyến đang tạm gián đoạn nên tôi đang hoạt động ở **chế độ trợ lý dự phòng** và chưa hiểu rõ hết ý của bạn.

Để tôi hỗ trợ chính xác nhất, bạn có thể:
- Mô tả rõ hơn **triệu chứng đang gặp** (ví dụ: đau đầu, sốt, đau dạ dày, ho, mất ngủ, đau lưng...) kèm thời gian bị.
- Hỏi về **cơ sở bệnh viện, phòng khám, bác sĩ, chuyên khoa, chính sách BHYT** hoặc bấm [Đặt lịch khám trực tuyến](/landing/dat-lich).
- Gọi trực tiếp Hotline **0941.298.865** hoặc nhắn **Lễ tân trực tuyến** (biểu tượng chat góc phải màn hình) để được hỗ trợ ngay!`;
}

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const { messages = [] } = body;

    if (!Array.isArray(messages) || messages.length === 0) {
      return NextResponse.json({ error: 'Nội dung tin nhắn không hợp lệ.' }, { status: 400 });
    }

    const lastUserMessage = [...messages]
      .reverse()
      .find((m: IncomingChatMessage) => m?.role === 'user' && typeof m.content === 'string');
    const userQuery = (lastUserMessage?.content || messages[messages.length - 1]?.content || '').trim();

    if (!userQuery) {
      return NextResponse.json({ error: 'Vui lòng nhập nội dung câu hỏi.' }, { status: 400 });
    }

    // BẢO MẬT (OWASP A02/A05): Chỉ đọc GEMINI_API_KEY từ biến môi trường phía máy chủ.
    // Tuyệt đối không nhận apiKey từ client và không dùng NEXT_PUBLIC_GEMINI_API_KEY để tránh lộ bí mật.
    const apiKey = cleanApiKey(process.env.GEMINI_API_KEY);

    // Nạp ngữ cảnh thật từ DB phòng khám (có cache 5 phút & fallback an toàn)
    const { snapshot, promptContext } = await loadClinicKnowledgeSafe(userQuery);

    // 1. NẾU CÓ GEMINI API KEY -> GỌI GOOGLE GEMINI THẬT VỚI NGỮ CẢNH PHÒNG KHÁM
    if (apiKey) {
      try {
        const contents = normalizeConversation(messages);

        if (contents.length > 0) {
          const fullSystemInstruction = promptContext
            ? `${BASE_SYSTEM_INSTRUCTION}\n\n${promptContext}`
            : BASE_SYSTEM_INSTRUCTION;

          const geminiPayload = {
            system_instruction: {
              parts: [{ text: fullSystemInstruction }],
            },
            contents,
            generationConfig: {
              temperature: 0.65,
              topK: 40,
              topP: 0.92,
              maxOutputTokens: 1536,
            },
          };

          const configuredModel = process.env.GEMINI_MODEL?.trim();
          const preferredHealthy =
            lastHealthyModel && Date.now() - lastHealthyModel.at < MODEL_HEALTH_TTL_MS
              ? lastHealthyModel.name
              : null;

          const orderedSet = new Set<string>();
          if (configuredModel) orderedSet.add(configuredModel);
          if (preferredHealthy) orderedSet.add(preferredHealthy);
          for (const m of DEFAULT_CANDIDATE_MODELS) orderedSet.add(m);
          const candidateModels = Array.from(orderedSet);

          let successReply = '';
          let usedModel = '';

          for (const model of candidateModels) {
            try {
              const res = await fetch(
                `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
                {
                  method: 'POST',
                  headers: {
                    'Content-Type': 'application/json',
                    'x-goog-api-key': apiKey,
                  },
                  body: JSON.stringify(geminiPayload),
                  signal: AbortSignal.timeout(8000),
                }
              );

              if (res.ok) {
                const data = await res.json();
                const text = extractGeminiReplyText(data);
                if (text) {
                  successReply = text;
                  usedModel = model;
                  lastHealthyModel = { name: model, at: Date.now() };
                  break;
                }
              } else {
                const errText = await res.text();
                console.warn(`[AI Chat] Model ${model} HTTP ${res.status}:`, errText.slice(0, 160));
                // Nếu API key sai hoàn toàn (401/403) thì dừng sớm không thử thêm model khác
                if (res.status === 401 || res.status === 403) {
                  break;
                }
              }
            } catch (modelErr) {
              console.warn(`[AI Chat] Model ${model} failed:`, modelErr instanceof Error ? modelErr.message : modelErr);
            }
          }

          if (successReply) {
            return NextResponse.json({
              reply: successReply,
              source: usedModel,
              modelLabel: formatModelLabel(usedModel),
              isLiveAI: true,
              groundedWithDb: Boolean(snapshot?.loadedFromDb),
            });
          }
        }
      } catch (geminiError) {
        console.error('[AI Chat] Không thể kết nối Gemini API:', geminiError);
      }
    }

    // 2. NẾU CHƯA CÓ KEY HOẶC LỖI -> DÙNG CLINICAL EXPERT ENGINE DỰ PHÒNG AN TOÀN
    const fallbackReply = generateSmartFallbackResponse(userQuery, snapshot);
    return NextResponse.json({
      reply: fallbackReply,
      source: 'medicare-expert-nlp',
      modelLabel: 'MediCare Engine',
      isLiveAI: false,
      groundedWithDb: Boolean(snapshot?.loadedFromDb),
      tip: apiKey
        ? 'Kết nối AI Cloud tạm gián đoạn, hệ thống đang trả lời bằng bộ quy tắc y khoa dự phòng.'
        : 'Hệ thống đang sử dụng bộ quy tắc y khoa dự phòng (chưa cấu hình GEMINI_API_KEY phía máy chủ).',
    });
  } catch (error: unknown) {
    console.error('[AI Chat] Lỗi API Chat:', error);
    return NextResponse.json(
      { error: 'Có lỗi xảy ra khi xử lý tin nhắn. Vui lòng thử lại.' },
      { status: 500 }
    );
  }
}
