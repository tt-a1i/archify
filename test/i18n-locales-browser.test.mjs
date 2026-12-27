import { test } from 'node:test';
import { chromePath, assertLocalizedViewer } from './helpers/i18n-browser.mjs';

const BROWSER_LOCALES = {
  ar: {
    title: (type) => `API Gateway · مخطّط-${type}`,
    toolbarLabel: 'أدواتُ عرض المخطّط',
    finder: { hidden: false, title: 'ابحث عن عقدة', searchLabel: 'ابحث في عُقد المخطّط' },
    route: { hidden: false, title: 'انقر حيث يبدأ المسار', label: 'امسح المسار المتتبَّع' },
    exportLabel: 'تصدير المخطّط',
    exportMenuLabel: 'تصدير',
    exportMenuText: /انسخ المخطّط/,
    presetBadges: {
      'signal-flow': { header: 'تدفّق الإشارة', plate: 'none' },
      blueprint: { header: 'مخطّط هندسي / إصدار ٠١', plate: '' },
      editorial: { header: 'تحريري / ملاحظة ميدانية', plate: 'ARCHIFY / لوحة ٠٤' },
    },
    shareCardFailure: 'سياقُ لوحة الرسم ثنائيِّ الأبعاد غير متاح لـبطاقة مشاركة',
  },
  ru: {
    title: (type) => `Локализация в браузере-${type}`,
    toolbarLabel: 'Управление видом диаграммы',
    finder: { hidden: false, title: 'Найти узел', searchLabel: 'Поиск узлов диаграммы' },
    route: { hidden: false, title: 'Выберите начало пути', label: 'Очистить маршрут' },
    exportLabel: 'Экспортировать диаграмму',
    exportMenuLabel: 'Экспорт',
    exportMenuText: /Копировать диаграмму/,
    presetBadges: {
      'signal-flow': { header: 'ПОТОК СИГНАЛОВ', plate: 'none' },
      blueprint: { header: 'ЧЕРТЁЖ / РЕД. 01', plate: '' },
      editorial: { header: 'РЕДАКЦИЯ / ЗАМЕТКА', plate: 'ARCHIFY / ЛИСТ 04' },
    },
    shareCardFailure: '2D-контекст Canvas недоступен для карточки для публикации',
  },
  th: {
    title: (type) => `การแปลในเบราว์เซอร์-${type}`,
    toolbarLabel: 'ตัวควบคุมมุมมองไดอะแกรม',
    finder: { hidden: false, title: 'ค้นหาโหนด', searchLabel: 'ค้นหาโหนดในไดอะแกรม' },
    route: { hidden: false, title: 'คลิกจุดเริ่มต้นของเส้นทาง', label: 'ล้างเส้นทางที่ไล่ไว้' },
    exportLabel: 'ส่งออกไดอะแกรม',
    exportMenuLabel: 'ส่งออก',
    exportMenuText: /คัดลอกไดอะแกรม/,
    presetBadges: {
      'signal-flow': { header: 'ซิกนัลโฟลว์', plate: 'none' },
      blueprint: { header: 'พิมพ์เขียว / REV 01', plate: '' },
      editorial: { header: 'เอดิทอเรียล / บันทึกภาคสนาม', plate: 'ARCHIFY / เพลต 04' },
    },
    shareCardFailure: 'ไม่พร้อมใช้งาน 2D canvas context สำหรับ การ์ดแชร์',
  },
  ja: {
    title: (type) => `ブラウザ翻訳-${type}`,
    toolbarLabel: 'ダイアグラム表示コントロール',
    finder: { hidden: false, title: 'ノードを検索', searchLabel: 'ダイアグラムノードを検索' },
    route: { hidden: false, title: '開始ノードを選択', label: 'トレース済みルートをクリア' },
    exportLabel: 'ダイアグラムをエクスポート',
    exportMenuLabel: 'エクスポート',
    exportMenuText: /ダイアグラムをコピー/,
    presetBadges: {
      'signal-flow': { header: 'シグナルフロー', plate: 'none' },
      blueprint: { header: 'ブループリント / 改訂01', plate: '' },
      editorial: { header: 'エディトリアル / フィールドノート', plate: 'ARCHIFY / プレート04' },
    },
    shareCardFailure: 'シェアカード の2Dキャンバスコンテキストを利用できません',
  },
};

test('real Chrome keeps Arabic UI localized with mixed-script authored titles in all five modes', {
  skip: chromePath ? false : 'Set ARCHIFY_CHROME to run the real browser localization regression.',
}, async () => {
  await assertLocalizedViewer('ar', BROWSER_LOCALES.ar);
});

test('real Chrome keeps Russian Viewer controls, exports, and accessibility labels localized', {
  skip: chromePath ? false : 'Set ARCHIFY_CHROME to run the real browser localization regression.',
}, async () => {
  await assertLocalizedViewer('ru', BROWSER_LOCALES.ru);
});

test('real Chrome keeps Thai Viewer controls, exports, and accessibility labels localized', {
  skip: chromePath ? false : 'Set ARCHIFY_CHROME to run the real browser localization regression.',
}, async () => {
  await assertLocalizedViewer('th', BROWSER_LOCALES.th);
});

test('real Chrome keeps Japanese Viewer controls, exports, and accessibility labels localized', {
  skip: chromePath ? false : 'Set ARCHIFY_CHROME to run the real browser localization regression.',
}, async () => {
  await assertLocalizedViewer('ja', BROWSER_LOCALES.ja);
});
