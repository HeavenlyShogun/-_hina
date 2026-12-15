import React, { memo, useCallback, useEffect, useState } from 'react';
import {
  ArrowLeftRight,
  BookOpen,
  ChevronDown,
  Cloud,
  Cpu,
  Disc3,
  Keyboard,
  ListMusic,
  Mic,
  Music2,
  Piano,
  Sparkles,
  X,
} from 'lucide-react';
import { APP_NAME } from '../config/branding';

const MANUAL_SECTIONS = [
  {
    id: 'stage-keys',
    title: '一、快速上手與 21 鍵演奏',
    summary: '滑鼠／觸控／鍵盤演奏、零延遲回饋、單鍵升半音與全音域原音高',
    icon: Keyboard,
    workspaceTab: 'stage',
    workspaceLabel: '前往演奏台',
    items: [
      {
        heading: '雙向輸入與零延遲回饋（滑鼠 / 觸控 / 電腦鍵盤）',
        body: '演奏台提供三排共 21 鍵透明玻璃全息琴鍵，對應電腦鍵盤高音排 Q-W-E-R-T-Y-U、中音排 A-S-D-F-G-H-J、低音排 Z-X-C-V-B-N-M。按下瞬間透過同步 DOM 回饋即時亮燈、綻放電光青漣漪並觸發真實音源發聲。',
      },
      {
        heading: '單鍵升半音 (#) 與進階演奏設定',
        body: '點擊任一琴鍵右上角的「#」按鈕可單獨將該鍵升半音（44×44px 觸控命中區，啟用時亮起琥珀金燈）；若需調整速度（BPM）、拍號、全域移調、主音量，或試聽並「寫入設定至譜面」，請展開琴鍵下方的「進階演奏設定」。',
      },
      {
        heading: '全音域原音高 vs 21 鍵折疊',
        body: '預設為「全音域原音高 (預設)」模式：播放 MIDI / TXT / MusicXML / JSON 曲譜時完整保留所有八度、升降記號與多聲部原音高，畫面 21 鍵僅做視覺對應亮燈導引。若想模擬 21 鍵風物之琴音域，可在音源區將音高映射切為「21鍵自然音折疊」或「21鍵半音吸附」。',
      },
      {
        heading: '曲庫選曲、快捷鍵與主播放控制列',
        body: '頂部曲目列可切換 47 首內建精選曲庫、設定自動播放快捷鍵（Space / Enter / 停用）或安裝桌面版 PWA。琴鍵上方的主播放控制列支援隨機播放、上一首、播放／暫停、從頭重播、下一首、循環模式（依序／清單循環／單曲循環／隨機）、時間軸拖曳預覽與播放佇列抽屜。',
      },
    ],
  },
  {
    id: 'cosmic-vinyl',
    title: '二、星河唱片軌跡與透明樂曲 ID 卡',
    summary: '星光音符直線升騰匯入五線譜收合唱片，支援沉浸模式與高透明琴鍵',
    icon: Disc3,
    workspaceTab: 'stage',
    workspaceLabel: '前往演奏台',
    items: [
      {
        heading: '四階段星光音符軌跡（直線升騰 → 切線匯入五線譜 → 收合唱片）',
        body: '每次敲擊琴鍵或自動演奏時，按鍵處會先綻放星芒並讓星光粒子垂直向上漂浮；達頂點後以平滑弧線切入背景星空的發光五線譜軌跡滑行，最終螺旋收合進左上角星河唱片核心並激起光環波紋。',
      },
      {
        heading: '透明樂曲 ID 卡抽出與歸位',
        body: '待機時，當前曲目的「透明樂曲 ID 卡」停泊於背景星河唱片旁（桌面寬螢幕顯示）。點擊鍵盤工具列的「開始播放」或直接點擊唱片旁的透明 ID 卡，卡片會平滑飛入鍵盤區啟動演奏；按下「暫停播放」即暫停並自動飛回唱片歸位。',
      },
      {
        heading: '收合琴鍵（僅留頂部導覽列）與高透明琴鍵模式',
        body: '點擊鍵盤區右上角的「收合琴鍵」或頂部導覽列的眼睛圖示，會自動隱藏全部面板、僅保留頂部導覽列，讓背景化為持續律動的數位星象儀。在該狀態下可點擊頂部「展開透明琴鍵」，單獨喚出高透明度玻璃琴鍵，邊彈奏邊透過琴鍵觀賞背景星軌律動，並可隨時點擊「恢復完整介面」或眼睛圖示返回。',
      },
    ],
  },
  {
    id: 'recorder',
    title: '三、彈奏錄製與多格式匯出',
    summary: '即時錄下即興彈奏，一鍵回放並匯出為 MIDI、ESP32 TXT 或 JSON',
    icon: Mic,
    workspaceTab: 'stage',
    workspaceLabel: '前往錄製區',
    items: [
      {
        heading: '開始與停止錄製',
        body: '點擊鍵盤區左上角的「錄製彈奏」即可即時捕捉你的滑鼠點擊、觸控、電腦鍵盤敲擊與外接 MIDI 鍵盤輸入（完整保留實際音高、力度與延音長度），並即時顯示錄製秒數與音符數。',
      },
      {
        heading: '一鍵載入播放與三格式下載',
        body: '按下「停止錄製」後，工具列會顯示「載入播放」以及 MIDI（.mid）、TXT（ESP32 硬體曲譜）、JSON（Slim Score）三個匯出按鈕，可直接回放或下載保存，也可點擊垃圾桶圖示清除重錄。',
      },
    ],
  },
  {
    id: 'instruments-band',
    title: '四、12 種精選音源與樂團 5 槽位模式',
    summary: '三大樂器家族分類、常駐核心鋼琴、疊音混音與 5 槽位完整樂團',
    icon: Music2,
    workspaceTab: 'stage',
    workspaceLabel: '前往音源區',
    items: [
      {
        heading: '三大樂器家族分類（共 12 種穩定音源）',
        body: '音源依樂器家族分為「核心與樂團」（常駐核心鋼琴、木吉他、電吉他、電貝斯、爵士鼓）、「管弦與豎琴」（小提琴、大提琴、豎琴、長笛）與「空靈與電子」（鋼片琴、空靈鼓、電子音），可按家族篩選並即時顯示各類樂器數量。',
      },
      {
        heading: '試聽音源與獨奏疊音模式',
        body: '點擊「試聽音源」可立刻預聽目前音色；開啟「疊音」開關後，可在獨奏模式下同時選取多種樂器（例如鋼琴＋豎琴或空靈鼓）疊加發聲。為避免排程殘留音，自動播放進行中會暫時鎖定樂器切換。',
      },
      {
        heading: '樂團 Band 5 槽位編制與一鍵預設',
        body: '切換至「樂團 Band (5 槽位)」後，系統自動將曲譜聲部分配至 Slot 1–5（Melody、Chords、Bass、Drums、Harmony）。每槽位皆可單獨開關、獨奏 (S)、試聽、指定聲部角色與任意樂器並調整音量；上方提供「標準五件套 Band」、「搖滾雙吉他五件套」、「空靈室內五重奏」三組一鍵編制與「重設」。',
      },
    ],
  },
  {
    id: 'import-export',
    title: '五、譜面匯入轉換與 ESP32 硬體匯出',
    summary: '支援 MIDI、TXT 雙格式、MusicXML / MXL 與 JSON 批量轉檔及硬體匯出',
    icon: Cpu,
    workspaceTab: 'io',
    workspaceLabel: '前往匯入匯出',
    items: [
      {
        heading: '多格式譜面匯入與自動健康檢查（含 .txt 雙格式）',
        body: '在「匯入匯出」工作區拖放或選取 .mid / .midi、.txt、.musicxml / .xml / .mxl 與 .json 檔案。.txt 自動辨識 ESP32 硬體曲譜（NOTE1+NOTE2,DUR,GAP）與純文字簡譜；多份 MusicXML / MXL 可選擇「逐檔獨立轉換」或「自然排序合併」。單檔自動健康檢查並立即載入演奏台，多檔則進入容錯批量佇列。',
      },
      {
        heading: '載入量化網格、逐首改檔名與批量轉出',
        body: '可先設定「載入量化網格」（原始時間、1/8、1/16、1/32 拍）再載入佇列曲目；批量轉換佇列中的每一首曲目皆可獨立修改「匯出檔名」並即時預覽 .mid 與 .txt 檔名，單首下載或勾選多首一鍵批量匯出 MIDI、ESP32 .txt、Slim JSON 皆會套用自訂檔名，亦可批次上傳至雲端曲庫。',
      },
      {
        heading: 'MIDI & ESP32 硬體曲譜匯出中心（獨立檔名與 boot.txt 快捷鍵）',
        body: '右側匯出中心提供獨立的「自訂匯出檔名」欄位（免填副檔名、不更動演奏台原曲名，可一鍵重設為原曲名），並即時預覽 .mid、ESP32 .txt、.json 三種實際下載檔名；可一鍵下載標準 .mid、JSON 備份，或 ESP32 SD 卡曲譜 .txt（支援一鍵「設為開機音效 boot.txt」、完整原曲音域 A0–C8 最多 6 聲部延音和弦／單音相容切換，亦可勾選輸出鼓組打擊脈衝 D: 指令）。',
      },
    ],
  },
  {
    id: 'midi-playlist-cloud',
    title: '六、外接 MIDI 鍵盤、歌單排程與雲端曲庫',
    summary: 'Web MIDI 實體鍵盤連線、排程連播歌單與 Google 雲端曲庫分享',
    icon: ListMusic,
    workspaceTab: 'cloud',
    workspaceLabel: '前往雲端曲庫',
    items: [
      {
        heading: '外接 MIDI 鍵盤（Web MIDI API）',
        body: '在演奏台展開「外接 MIDI 鍵盤」抽屜，接上 USB / BLE MIDI 鍵盤後點擊「重新掃描 MIDI」即可演奏與錄音；支援裝置／通道篩選、鍵位映射模式、力度曲線、八度移位、CC64 延音踏板、釋放全鍵（Panic）與內建模擬測試鍵（含 C 大調和弦測試）。',
      },
      {
        heading: '我的歌單與排程循環',
        body: '展開「我的歌單與排程」抽屜可一鍵「匯入預設曲庫」或從曲庫逐首加入待播佇列，透過上移／下移按鈕調整順序，並切換依序播放、清單循環、單曲循環或隨機播放模式。',
      },
      {
        heading: 'Google 登入、雲端同步與分享連結',
        body: '未登入即可完整離線使用；點擊右上角「Google 登入」後，可在「雲端曲庫」檢視「我的樂譜」與「玩家共享」（支援前端 200 筆即時標題搜尋）、自動同步目前曲目、一鍵上傳全部本機譜面，並產生公開分享連結（?scoreId=...）供他人直接開啟演奏。',
      },
    ],
  },
];

const UserManualDrawer = memo(({
  isOpen = false,
  onClose,
  onNavigateTab,
}) => {
  const [expandedIds, setExpandedIds] = useState(() => new Set(['stage-keys', 'cosmic-vinyl']));

  const allExpanded = expandedIds.size === MANUAL_SECTIONS.length;

  useEffect(() => {
    if (!isOpen) return undefined;
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose?.();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  const toggleSection = useCallback((id) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const handleToggleAll = useCallback(() => {
    setExpandedIds((prev) => (
      prev.size === MANUAL_SECTIONS.length
        ? new Set()
        : new Set(MANUAL_SECTIONS.map((section) => section.id))
    ));
  }, []);

  const handleJumpToSection = useCallback((id) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      next.add(id);
      return next;
    });
    const el = document.getElementById(`manual-section-${id}`);
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, []);

  const handleJumpWorkspace = useCallback((tabId) => {
    onNavigateTab?.(tabId);
    onClose?.();
  }, [onClose, onNavigateTab]);

  if (!isOpen) return null;

  return (
    <div
      id="universe-manual-backdrop"
      role="presentation"
      onPointerDown={(event) => {
        event.stopPropagation();
        if (event.target === event.currentTarget) {
          onClose?.();
        }
      }}
      className="fixed inset-0 z-50 flex items-start justify-end bg-slate-950/65 p-0 backdrop-blur-sm sm:p-4"
    >
      <aside
        id="universe-manual-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="universe-manual-title"
        onPointerDown={(event) => event.stopPropagation()}
        className="flex h-full w-full max-w-2xl flex-col overflow-hidden border border-sky-300/25 bg-[linear-gradient(155deg,rgba(7,16,38,0.96),rgba(13,22,48,0.94))] text-slate-100 shadow-[0_32px_100px_rgba(2,6,23,0.78)] sm:max-h-[calc(100vh-2rem)] sm:rounded-3xl"
      >
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-sky-300/15 px-5 py-4 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-cyan-300/35 bg-cyan-500/15 text-cyan-200">
              <BookOpen size={18} />
            </div>
            <div>
              <h2 id="universe-manual-title" className="text-base font-bold tracking-tight text-white">
                {APP_NAME} 操作說明書
              </h2>
              <p className="text-xs text-slate-400">
                完整功能指南 · 可自由展開、收合各章節或隨時關閉
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleToggleAll}
              className="inline-flex min-h-9 items-center gap-1.5 whitespace-nowrap rounded-xl border border-sky-300/25 bg-slate-900/80 px-3 text-xs font-semibold text-sky-100 transition-colors hover:border-cyan-300/50 hover:bg-slate-800/90"
            >
              <span>{allExpanded ? '全部收合' : '全部展開'}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="關閉操作說明書"
              title="關閉操作說明書 (Esc)"
              className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-slate-700 bg-slate-900/80 text-slate-300 transition-colors hover:border-slate-500 hover:bg-slate-800 hover:text-white"
            >
              <X size={16} />
            </button>
          </div>
        </div>

        {/* Quick-jump index bar */}
        <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-800/80 bg-slate-950/45 px-5 py-2.5 sm:px-6">
          {MANUAL_SECTIONS.map((section, idx) => (
            <button
              key={section.id}
              type="button"
              onClick={() => handleJumpToSection(section.id)}
              className={`inline-flex items-center gap-1 whitespace-nowrap rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                expandedIds.has(section.id)
                  ? 'border-cyan-300/45 bg-cyan-500/15 text-cyan-100'
                  : 'border-slate-800 bg-slate-900/60 text-slate-400 hover:border-slate-600 hover:text-slate-100'
              }`}
            >
              <span className="font-mono text-[10px] opacity-75">0{idx + 1}</span>
              <span>{section.title.replace(/^.+、/, '')}</span>
            </button>
          ))}
        </div>

        {/* Scrollable Accordion Chapters */}
        <div className="custom-scrollbar flex-1 space-y-3 overflow-y-auto px-5 py-4 sm:px-6">
          {MANUAL_SECTIONS.map((section) => {
            const Icon = section.icon;
            const isExpanded = expandedIds.has(section.id);

            return (
              <section
                key={section.id}
                id={`manual-section-${section.id}`}
                className="overflow-hidden rounded-2xl border border-sky-300/16 bg-slate-950/55 transition-colors hover:border-sky-300/28"
              >
                <button
                  type="button"
                  onClick={() => toggleSection(section.id)}
                  aria-expanded={isExpanded}
                  className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-sky-400/25 bg-sky-500/10 text-cyan-300">
                      <Icon size={15} />
                    </span>
                    <div className="min-w-0">
                      <h3 className="text-sm font-bold text-slate-50">{section.title}</h3>
                      <p className="truncate text-xs text-slate-400">{section.summary}</p>
                    </div>
                  </div>
                  <ChevronDown
                    size={16}
                    className={`shrink-0 text-slate-400 transition-transform duration-200 ${isExpanded ? 'rotate-180 text-cyan-300' : ''}`}
                  />
                </button>

                {isExpanded ? (
                  <div className="space-y-3 border-t border-slate-800/80 bg-slate-950/35 px-4 py-3.5">
                    {section.items.map((item) => (
                      <div key={item.heading} className="space-y-1">
                        <h4 className="flex items-center gap-1.5 text-xs font-bold text-cyan-200">
                          <Sparkles size={11} className="shrink-0 text-amber-300/90" />
                          <span>{item.heading}</span>
                        </h4>
                        <p className="pl-4 text-xs leading-relaxed text-slate-300">
                          {item.body}
                        </p>
                      </div>
                    ))}
                    <div className="flex justify-end pt-1">
                      <button
                        type="button"
                        onClick={() => handleJumpWorkspace(section.workspaceTab)}
                        className="inline-flex min-h-8 items-center gap-1.5 whitespace-nowrap rounded-lg border border-cyan-400/35 bg-cyan-500/12 px-3 text-[11px] font-semibold text-cyan-100 transition-colors hover:bg-cyan-500/22"
                      >
                        {section.workspaceTab === 'stage' ? <Piano size={12} /> : null}
                        {section.workspaceTab === 'io' ? <ArrowLeftRight size={12} /> : null}
                        {section.workspaceTab === 'cloud' ? <Cloud size={12} /> : null}
                        <span>{section.workspaceLabel}</span>
                      </button>
                    </div>
                  </div>
                ) : null}
              </section>
            );
          })}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-sky-300/15 bg-slate-950/60 px-5 py-3 text-[11px] text-slate-400 sm:px-6">
          <span>提示：按 Esc 鍵或點擊背景即可快速關閉說明書。</span>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex min-h-8 items-center rounded-lg border border-slate-700 bg-slate-900 px-3 font-semibold text-slate-200 transition-colors hover:border-cyan-300/45 hover:text-white"
          >
            關閉說明書
          </button>
        </div>
      </aside>
    </div>
  );
});

UserManualDrawer.displayName = 'UserManualDrawer';

export default UserManualDrawer;
