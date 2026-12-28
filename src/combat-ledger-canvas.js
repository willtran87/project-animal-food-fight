(() => {
  "use strict";

  function detailsButtonRect(x = 720, y = 188, maxWidth = 268) {
    return { x: x + maxWidth - 74, y: y - 15, w: 74, h: 22 };
  }

  function timelineLayout(rect, eventTypeFilters = []) {
    const detail = { x: rect.x + 10, y: rect.y + rect.h - 62, w: rect.w - 20, h: 52 };
    const chipsY = rect.y + 31;
    let chipX = rect.x + 12;
    const keyChip = { rect: { x: chipX, y: chipsY, w: 40, h: 19 } };
    chipX += keyChip.rect.w + 4;
    const typeChips = eventTypeFilters.map((filter) => {
      const w = filter.id === "ko" ? 34 : filter.id === "damage" ? 42 : filter.id === "support" ? 48 : 48;
      const chip = { filter, rect: { x: chipX, y: chipsY, w, h: 19 } };
      chipX += w + 4;
      return chip;
    });
    return {
      keyChip,
      typeChips,
      detail,
      rowStartY: rect.y + 59,
      rowBottom: detail.y - 6,
      rowH: 23,
    };
  }

  function logVisibleRows(rect, eventTypeFilters = []) {
    const layout = timelineLayout(rect, eventTypeFilters);
    return Math.max(1, Math.floor((layout.rowBottom - layout.rowStartY) / layout.rowH));
  }

  function visibleLogRows(options = {}) {
    const rect = options.rect;
    const events = options.events || [];
    const eventTypeFilters = options.eventTypeFilters || [];
    const layout = timelineLayout(rect, eventTypeFilters);
    const visibleRows = logVisibleRows(rect, eventTypeFilters);
    const maxOffset = Math.max(0, events.length - visibleRows);
    const scrollOffset = Math.max(0, Math.min(maxOffset, Math.round(Number(options.scrollOffset) || 0)));
    const end = Math.max(0, events.length - scrollOffset);
    const start = Math.max(0, end - visibleRows);
    const visible = events.slice(start, end);
    return {
      events,
      visible,
      start,
      end,
      visibleRows,
      scrollOffset,
      rows: visible.map((event, index) => ({
        event,
        index: start + index,
        rect: { x: rect.x + 8, y: layout.rowStartY - 13 + index * layout.rowH, w: rect.w - 22, h: 21 },
      })),
      layout,
    };
  }

  function reviewRects(options = {}) {
    const panel = options.panel;
    const units = options.units || [];
    const filters = options.filters || [];
    const leftX = panel.x + 18;
    const leftW = 322;
    const logX = panel.x + 348;
    const logW = panel.x + panel.w - 18 - logX;
    const participantsPanel = { x: panel.x + 10, y: panel.y + 330, w: leftW + 16, h: 180 };
    const participantsViewport = {
      x: participantsPanel.x + 6,
      y: participantsPanel.y + 42,
      w: participantsPanel.w - 12,
      h: participantsPanel.h - 48,
    };
    const participantCols = 2;
    const participantColGap = 6;
    const participantScrollTrackW = 8;
    const participantRowH = 13;
    const participantRowStep = 14;
    const totalParticipantRows = Math.ceil(units.length / participantCols);
    const visibleParticipantRows = Math.max(1, Math.floor(participantsViewport.h / participantRowStep));
    const maxParticipantScroll = Math.max(0, totalParticipantRows * participantRowStep - participantsViewport.h);
    const participantScrollOffset = Math.max(
      0,
      Math.min(maxParticipantScroll, Number(options.participantScrollOffset) || 0),
    );
    const participantContentW = participantsViewport.w - (maxParticipantScroll > 0 ? participantScrollTrackW + 4 : 4);
    const participantColW = Math.floor((participantContentW - participantColGap * (participantCols - 1)) / participantCols);
    const participantScrollbar = maxParticipantScroll > 0
      ? {
          x: participantsViewport.x + participantsViewport.w - participantScrollTrackW,
          y: participantsViewport.y,
          w: participantScrollTrackW,
          h: participantsViewport.h,
        }
      : null;
    const participantScrollThumb = participantScrollbar
      ? (() => {
          const totalContentH = participantScrollbar.h + maxParticipantScroll;
          const thumbH = Math.max(18, Math.round((participantScrollbar.h / totalContentH) * participantScrollbar.h));
          const ratio = participantScrollOffset / Math.max(1, maxParticipantScroll);
          const thumbY = participantScrollbar.y + Math.round((participantScrollbar.h - thumbH) * ratio);
          return {
            x: participantScrollbar.x + 1,
            y: thumbY,
            w: participantScrollbar.w - 2,
            h: thumbH,
          };
        })()
      : null;
    return {
      panel,
      close: { x: panel.x + panel.w - 44, y: panel.y + 12, w: 26, h: 26 },
      prev: { x: panel.x + 18, y: panel.y + 42, w: 28, h: 24 },
      next: { x: panel.x + 52, y: panel.y + 42, w: 28, h: 24 },
      track: { x: panel.x + 94, y: panel.y + 50, w: 246, h: 8 },
      mini: { x: leftX, y: panel.y + 82, w: leftW, h: 248 },
      participantsPanel,
      participantsViewport,
      participantScrollbar,
      participantScrollThumb,
      participantRowStep,
      visibleParticipantRows,
      participantScrollOffset,
      maxParticipantScroll,
      units: units.map((unit, index) => {
        const col = index % participantCols;
        const row = Math.floor(index / participantCols);
        return {
          unit,
          rect: {
            x: participantsViewport.x + 2 + col * (participantColW + participantColGap),
            y: participantsViewport.y + row * participantRowStep - participantScrollOffset,
            w: participantColW,
            h: participantRowH,
          },
        };
      }),
      filters: filters.map((filter, index) => ({
        filter,
        rect: { x: logX + index * 76, y: panel.y + 42, w: 70, h: 24 },
      })),
      log: { x: logX, y: panel.y + 82, w: logW, h: 428 },
    };
  }

  window.FoodAnimalsCombatLedgerCanvas = Object.freeze({
    detailsButtonRect,
    timelineLayout,
    logVisibleRows,
    visibleLogRows,
    reviewRects,
  });
})();
