import type { Locale } from '../i18n/translations';
import { IconClose } from './icons';

interface ShortcutsModalProps {
  open: boolean;
  locale: Locale;
  onClose: () => void;
}

export function ShortcutsModal({ open, locale, onClose }: ShortcutsModalProps) {
  if (!open) return null;
  const zh = locale === 'zh';

  const groups = [
    {
      title: zh ? '挑片与星级标记' : 'Triage & Ratings',
      items: [
        { keys: ['P'], desc: zh ? '标记保留 (Pick · 翠绿)' : 'Flag as Pick / Keep (Emerald)' },
        { keys: ['X'], desc: zh ? '标记淘汰 (Reject · 朱红)' : 'Flag as Reject (Vermilion)' },
        { keys: ['U'], desc: zh ? '清除保留/淘汰标记' : 'Clear Pick / Reject flag' },
        { keys: ['1', '5'], desc: zh ? '打 1–5 星级（0 清除星级）' : 'Assign 1–5 Star rating (0 clears)' },
      ],
    },
    {
      title: zh ? '光学放大与导航' : 'Navigation & Optical Loupe',
      items: [
        { keys: ['J', '→'], desc: zh ? '下一张照片' : 'Next photo' },
        { keys: ['K', '←'], desc: zh ? '上一张照片' : 'Previous photo' },
        { keys: ['C'], desc: zh ? '切换 200% 多图同步放大镜' : 'Toggle Synchronized Compare Loupe' },
        { keys: ['Space'], desc: zh ? '单图 200% 放大镜开关' : 'Toggle single-frame 200% Loupe' },
        { keys: ['H'], desc: zh ? '曝光溢出斑马纹（≥252 高光 / ≤3 死黑）' : 'Toggle Exposure Clipping Blinkies (≥252 / ≤3)' },
      ],
    },
    {
      title: zh ? '工作区切换' : 'Workspace',
      items: [
        { keys: ['G'], desc: zh ? '连拍分组主视图' : 'Burst Stacks single stage' },
        { keys: ['E'], desc: zh ? '无损导出与存储瘦身面板' : 'Export, XMP & Storage Slimmer' },
        { keys: ['?'], desc: zh ? '打开 / 关闭快捷键面板' : 'Toggle Keyboard Shortcuts modal' },
        { keys: ['Esc'], desc: zh ? '关闭弹窗或面板' : 'Close open modal / popover' },
      ],
    },
  ];

  return (
    <div className="overlay-modal" role="dialog" aria-modal="true" onClick={onClose}>
      <div className="shortcuts-dialog" onClick={(e) => e.stopPropagation()}>
        <div className="shortcuts-head">
          <div>
            <h3>{zh ? '键盘快捷键 · 暗房极速工作流' : 'Keyboard Shortcuts · 60fps Darkroom Triage'}</h3>
            <p>
              {zh
                ? '完整兼容 Lightroom / Photo Mechanic 挑片肌肉记忆'
                : 'Compatible with Lightroom & Photo Mechanic muscle memory'}
            </p>
          </div>
          <button type="button" className="btn-icon" onClick={onClose} aria-label="Close">
            <IconClose className="icon-14" />
          </button>
        </div>

        <div className="shortcuts-grid">
          {groups.map((group) => (
            <div key={group.title} className="shortcut-group">
              <h4>{group.title}</h4>
              <ul>
                {group.items.map((item) => (
                  <li key={item.desc}>
                    <span className="shortcut-keys">
                      {item.keys.map((k) => (
                        <kbd key={k}>{k}</kbd>
                      ))}
                    </span>
                    <span className="shortcut-desc">{item.desc}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
