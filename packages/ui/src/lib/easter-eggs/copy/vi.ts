import type { EasterEggCopy } from './types';

export const copy: EasterEggCopy = {
  draftTitle: {
    everyday: [
      'Hôm nay {project} cần gì nào?',
      'Code mới hay fix bug cũ trong {project}?',
      'Bug hay ý tưởng? {project} chơi được hết.',
      'Bắt đầu từ đâu trong {project} đây?',
      'Nay làm gì cho {project}? Chạy được là được.',
      'Mở bát {project} thôi.',
    ],
    deepNight: [
      'Giờ này còn thức? {project} hôm nay sao rồi?',
      'Ca đêm mở cửa. {project} có gì hot?',
      'Cả nhà ngủ hết, còn mỗi mình với {project}.',
      'Bug cũng đi ngủ rồi. Lén bắt chúng trong {project} không?',
      'Đêm khuya code mượt. Tiếp theo {project} làm gì?',
      'Mai dậy nổi không đó? Thôi, {project} trước đã.',
    ],
    halloween: [
      'Đang triệu hồi gì trong {project} thế?',
      'Con bug ma nào đang ám {project}?',
    ],
    newYearsEve: ['Ráng thêm một commit cho {project} trước giao thừa không?'],
    newYearsDay: ['Khai xuân {project}, mở hàng việc gì đây?'],
  },
  gitClean: {
    everyday: [
      'Sạch đến mức đáng ngờ.',
      'Chưa có gì để commit. Tranh thủ hưởng thụ sự bình yên.',
      'Sạch bong kin kít. Tới giờ bày bừa rồi.',
      'Prompt vài câu là có thay đổi ngay thôi.',
      'Commit hết rồi. Được phép đi pha cà phê sữa đá.',
      'Working tree trống trơn như ví cuối tháng.',
    ],
    halloween: ['Không có gì để commit. Không có gì phải sợ.'],
    newYearsEve: ['Tất niên với working tree sạch tinh tươm.'],
    newYearsDay: ['Đầu năm sạch sẽ, cả năm suôn sẻ.'],
  },
  push: {
    fridayEvening: [
      { title: 'Gan đấy.', description: 'Push tối thứ Sáu. Cuối tuần của ai đó vừa run lên một nhịp.' },
      { title: 'Chơi lớn.', description: 'Deploy tối thứ Sáu. Cầu cho người trực được ngủ yên.' },
      { title: 'Push vào cuối tuần rồi nhé.', description: 'Mong là nó không gọi điện cho bạn lúc nhậu.' },
      { title: 'Đã nhận push thứ Sáu.', description: 'Thắp nén nhang cho production đi.' },
      { title: 'Đã push.', description: 'Không phải ai cũng dám làm vậy vào tối thứ Sáu.' },
    ],
    smallHours: [
      { title: 'Push lúc {time}.', description: 'Đi ngủ thôi, xứng đáng lắm rồi.' },
      { title: 'Push lúc {time}.', description: 'Code đêm có cái duyên riêng của nó.' },
      { title: 'Push lúc {time}.', description: 'Quà bất ngờ cho đồng đội sáng mai.' },
      { title: 'Push đêm, {time}.', description: 'Giờ yên tĩnh nhất cho thay đổi liều nhất.' },
      { title: '{time}, đã push.', description: 'Code an toàn rồi. Thở ra được rồi đó.' },
    ],
  },
  thinking: [
    'đang nghiền ngẫm',
    'đang vò đầu bứt tai',
    'đang nhìn trần nhà',
    'đang hỏi ý vịt cao su',
    'đang cân đo từng token',
    'đang lẩm bẩm một mình',
    'đang pha cà phê cho tỉnh',
    'đang đọc kỹ từng chữ',
    'chắc đang nghĩ hơi sâu',
    'đang tra Stack Overflow trong đầu',
    'đang khấn cho code chạy',
    'đang gõ thử, không được thì gõ lại',
    'đang tính chuyện lớn',
  ],
  netDeletionCommit: [
    { title: { one: '{count} dòng về hưu.', other: '{count} dòng về hưu.' }, description: 'Các bạn ấy đã cống hiến hết mình.' },
    { title: { one: '−{count} dòng.', other: '−{count} dòng.' }, description: 'Loại commit hiếm có khó tìm.' },
    { title: { one: 'Nhẹ đi {count} dòng.', other: 'Nhẹ đi {count} dòng.' }, description: 'Không ai phải review đống đó nữa.' },
    { title: { one: 'Bay màu {count} dòng.', other: 'Bay màu {count} dòng.' }, description: 'Coi như chúng chưa từng tồn tại.' },
  ],
};
