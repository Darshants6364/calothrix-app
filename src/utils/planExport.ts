import type { DietPlan, WorkoutPlan } from '../types/calotrix.ts';

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function sanitizeFilename(title: string): string {
  return (
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || 'calotrix-plan'
  );
}

function buildPlanExportLines(plan: WorkoutPlan | DietPlan, kind: 'workout' | 'diet'): {
  subtitle: string;
  meta: string;
  sections: { heading: string; rows: string[] }[];
} {
  if (kind === 'workout') {
    const wp = plan as WorkoutPlan;
    return {
      subtitle: 'Calotrix Workout Plan',
      meta: `${wp.weeksCount} weeks · ${wp.days.length} days${wp.startDate ? ` · Starts ${wp.startDate}` : ''}`,
      sections: wp.days.map((d) => ({
        heading: `${d.label} (${d.focus} · ${d.durationMin} min)`,
        rows: d.exercises.map(
          (ex, idx) =>
            `${idx + 1}. ${ex.name} — ${ex.sets} x ${ex.reps} (Rest ${ex.restSec}s)`
        ),
      })),
    };
  }
  const dp = plan as DietPlan;
  return {
    subtitle: 'Calotrix Nutrition Plan',
    meta: `Target: ${dp.targetKcal} kcal/day${dp.startDate ? ` · Starts ${dp.startDate}` : ''}`,
    sections: dp.days.map((d) => ({
      heading: d.label,
      rows: d.meals.map((m) => {
        const altNote = m.alternatives?.length ? ` | Swaps: ${m.alternatives.slice(0, 2).join(', ')}` : '';
        return `${m.slotLabel || m.slot} (${m.timeLabel}): ${m.summary} [${m.calories} kcal · P ${m.protein}g · C ${m.carbs}g · F ${m.fat}g]${altNote}`;
      }),
    })),
  };
}

function wrapTextCanvas(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const test = current ? `${current} ${word}` : word;
    if (ctx.measureText(test).width > maxWidth && current) {
      lines.push(current);
      current = word;
    } else {
      current = test;
    }
  }
  if (current) lines.push(current);
  return lines;
}

export async function exportPlanAsPng(
  plan: WorkoutPlan | DietPlan,
  kind: 'workout' | 'diet'
): Promise<void> {
  const { subtitle, meta, sections } = buildPlanExportLines(plan, kind);
  const width = 1080;
  const padding = 64;
  const contentWidth = width - padding * 2;

  const measureCanvas = document.createElement('canvas');
  const mctx = measureCanvas.getContext('2d');
  if (!mctx) return;

  let estimatedHeight = 240;
  mctx.font = '400 22px system-ui, -apple-system, sans-serif';
  const wrappedSections = sections.map((sec) => {
    const rows = sec.rows.flatMap((r) => wrapTextCanvas(mctx, r, contentWidth - 40));
    estimatedHeight += 76 + rows.length * 32;
    return { heading: sec.heading, rows };
  });

  const height = Math.max(900, estimatedHeight + 80);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  // Obsidian background card matching Calotrix palette
  ctx.fillStyle = '#0F1115';
  ctx.fillRect(0, 0, width, height);

  ctx.fillStyle = '#F28C28';
  ctx.fillRect(padding, 56, 72, 6);

  ctx.fillStyle = '#F28C28';
  ctx.font = '700 20px system-ui, -apple-system, sans-serif';
  ctx.fillText(subtitle.toUpperCase(), padding, 102);

  ctx.fillStyle = '#F4F5F7';
  ctx.font = '700 42px system-ui, -apple-system, sans-serif';
  ctx.fillText(plan.title, padding, 152, contentWidth);

  ctx.fillStyle = '#9EA4B0';
  ctx.font = '500 22px system-ui, -apple-system, sans-serif';
  ctx.fillText(meta, padding, 192, contentWidth);

  let y = 240;
  for (const sec of wrappedSections) {
    const boxHeight = 56 + sec.rows.length * 32 + 20;
    ctx.fillStyle = '#181B22';
    ctx.fillRect(padding, y, contentWidth, boxHeight);
    ctx.strokeStyle = '#2A2F3A';
    ctx.lineWidth = 2;
    ctx.strokeRect(padding, y, contentWidth, boxHeight);

    ctx.fillStyle = '#F28C28';
    ctx.font = '700 24px system-ui, -apple-system, sans-serif';
    ctx.fillText(sec.heading, padding + 24, y + 40, contentWidth - 48);

    ctx.fillStyle = '#E5E7EB';
    ctx.font = '400 22px system-ui, -apple-system, sans-serif';
    let rowY = y + 76;
    for (const row of sec.rows) {
      ctx.fillText(row, padding + 24, rowY, contentWidth - 48);
      rowY += 32;
    }
    y += boxHeight + 24;
  }

  ctx.fillStyle = '#6B7280';
  ctx.font = '500 18px system-ui, -apple-system, sans-serif';
  ctx.fillText('Generated with Calotrix', padding, height - 32);

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (blob) {
    triggerDownload(blob, `${sanitizeFilename(plan.title)}.png`);
  }
}

function escapePdfText(raw: string): string {
  // Strip non-ASCII chars gracefully for Helvetica WinAnsiEncoding and escape ()\
  const ascii = raw.replace(/[^\x20-\x7E]/g, '-');
  return ascii.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function wrapLineChars(text: string, maxChars = 84): string[] {
  const words = text.split(/\s+/);
  const out: string[] = [];
  let line = '';
  for (const w of words) {
    const next = line ? `${line} ${w}` : w;
    if (next.length > maxChars && line) {
      out.push(line);
      line = w;
    } else {
      line = next;
    }
  }
  if (line) out.push(line);
  return out;
}

export function exportPlanAsPdf(plan: WorkoutPlan | DietPlan, kind: 'workout' | 'diet'): void {
  const { subtitle, meta, sections } = buildPlanExportLines(plan, kind);

  const commands: string[] = [];
  const pushText = (text: string, x: number, y: number, size: number, bold = false) => {
    commands.push(
      `BT /${bold ? 'F2' : 'F1'} ${size} Tf 1 0 0 1 ${x} ${y} Tm (${escapePdfText(text)}) Tj ET`
    );
  };

  // Page size: A4 (595 x 842 pt)
  const pages: string[][] = [[]];
  let pageIdx = 0;
  let y = 785;

  const ensureSpace = (needed: number) => {
    if (y - needed < 60) {
      pages.push([]);
      pageIdx += 1;
      y = 785;
    }
  };

  pages[pageIdx].push(`BT /F2 11 Tf 1 0 0 1 48 ${y} Tm (${escapePdfText(subtitle.toUpperCase())}) Tj ET`);
  y -= 24;
  pages[pageIdx].push(`BT /F2 20 Tf 1 0 0 1 48 ${y} Tm (${escapePdfText(plan.title)}) Tj ET`);
  y -= 18;
  pages[pageIdx].push(`BT /F1 11 Tf 1 0 0 1 48 ${y} Tm (${escapePdfText(meta)}) Tj ET`);
  y -= 28;

  for (const sec of sections) {
    ensureSpace(44);
    pages[pageIdx].push(`BT /F2 13 Tf 1 0 0 1 48 ${y} Tm (${escapePdfText(sec.heading)}) Tj ET`);
    y -= 18;
    for (const row of sec.rows) {
      const wrapped = wrapLineChars(row, 84);
      ensureSpace(wrapped.length * 14 + 4);
      for (const line of wrapped) {
        pages[pageIdx].push(`BT /F1 10 Tf 1 0 0 1 56 ${y} Tm (${escapePdfText(line)}) Tj ET`);
        y -= 14;
      }
      y -= 2;
    }
    y -= 12;
  }

  void pushText;

  // Build valid minimal PDF 1.4
  const objects: string[] = [];
  // 1: Catalog, 2: Pages, 3: F1 Helvetica, 4: F2 Helvetica-Bold
  const pageObjNums: number[] = [];
  let nextObj = 5;
  const pageSpecs: { pageObj: number; contentObj: number; stream: string }[] = [];

  for (const pageCmds of pages) {
    const contentObj = nextObj++;
    const pageObj = nextObj++;
    pageObjNums.push(pageObj);
    pageSpecs.push({ pageObj, contentObj, stream: pageCmds.join('\n') });
  }

  objects[1] = `1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n`;
  objects[2] = `2 0 obj\n<< /Type /Pages /Kids [${pageObjNums.map((n) => `${n} 0 R`).join(' ')}] /Count ${pageObjNums.length} >>\nendobj\n`;
  objects[3] = `3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n`;
  objects[4] = `4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n`;

  for (const spec of pageSpecs) {
    objects[spec.contentObj] = `${spec.contentObj} 0 obj\n<< /Length ${spec.stream.length} >>\nstream\n${spec.stream}\nendstream\nendobj\n`;
    objects[spec.pageObj] = `${spec.pageObj} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${spec.contentObj} 0 R >>\nendobj\n`;
  }

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (let i = 1; i < nextObj; i += 1) {
    offsets[i] = pdf.length;
    pdf += objects[i];
  }
  const xrefOffset = pdf.length;
  pdf += `xref\n0 ${nextObj}\n`;
  pdf += '0000000000 65535 f \n';
  for (let i = 1; i < nextObj; i += 1) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${nextObj} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;

  const blob = new Blob([pdf], { type: 'application/pdf' });
  triggerDownload(blob, `${sanitizeFilename(plan.title)}.pdf`);
}
