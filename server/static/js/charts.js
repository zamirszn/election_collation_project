/* Charts for the public results pages and the admin situation room.
 *
 * Chart.js 4.4.7 is vendored beside this file as chart.umd.min.js (the exact
 * UMD build from the chart.js npm package, MIT licence; see the banner at the
 * top of that file). No CDN is used, so the pages keep working offline.
 *
 * The server renders every figure into an inert
 * <script type="application/json" id="..."> block (Django's json_script), so a
 * chart is never built by string interpolation and the HTML escaping is
 * handled by the template filter. The matching canvas is a <canvas> with
 * role="img" and an aria-label describing the data; the table or bar list
 * beside it is always present and is the accessible fallback when scripts are
 * off or Chart.js has not loaded.
 *
 * Data shape (one JSON object per chart):
 *   {
 *     "labels": ["APC", "PDP"],
 *     "datasets": [
 *       {"label": "Votes", "data": [120, 80], "color": "#0f6b43"},
 *       {"label": "PDP", "data": [10, 20], "color": "#be123c"}
 *     ],
 *     "meta": ["optional", "tooltip", "lines"],   // optional, per bar
 *     "index_axis": "y",                          // horizontal bars
 *     "stacked": false,
 *     "unit": "votes"
 *   }
 *
 * The single-series form uses "colors" (one hex per bar, for party colours);
 * a multi-series form uses "color" on each dataset. When there are more than
 * eight series the server folds the tail into "Other".
 *
 * Public figures panels are swapped by HTMX every 20 s. On htmx:afterSwap the
 * canvases inside the new markup are initialised again (destroying any old
 * Chart instance bound to the same canvas first). Without HTMX the same
 * initCharts() runs on DOMContentLoaded.
 */
(function () {
  "use strict";

  var registry = typeof WeakMap === "function" ? new WeakMap() : null;

  function cssVar(name, fallback) {
    try {
      var value = getComputedStyle(document.documentElement)
        .getPropertyValue(name)
        .trim();
      return value || fallback;
    } catch (error) {
      return fallback;
    }
  }

  function theme() {
    return {
      ink: cssVar("--ink", "#10241b"),
      inkSoft: cssVar("--ink-soft", "#3c5148"),
      line: cssVar("--line", "#d9ded8"),
      card: cssVar("--card", "#ffffff"),
      green: cssVar("--green", "#0f6b43"),
      font:
        'system-ui, -apple-system, "Segoe UI", Roboto, Ubuntu, sans-serif',
    };
  }

  function formatNumber(value) {
    var number = Number(value);
    if (!isFinite(number)) return String(value);
    return number.toLocaleString();
  }

  function readData(scriptId) {
    var node = document.getElementById(scriptId);
    if (!node) return null;
    try {
      var parsed = JSON.parse(node.textContent || "{}");
      if (!parsed || !Array.isArray(parsed.labels) || !Array.isArray(parsed.datasets)) {
        return null;
      }
      return parsed;
    } catch (error) {
      return null;
    }
  }

  function hasData(data) {
    if (!data || !data.labels.length || !data.datasets.length) return false;
    return data.datasets.some(function (dataset) {
      return (
        Array.isArray(dataset.data) &&
        dataset.data.some(function (value) {
          return Number(value) > 0;
        })
      );
    });
  }

  function isHorizontal(data) {
    return data.index_axis === "y";
  }

  function datasetsFor(data, colors) {
    var multi = data.datasets.length > 1;
    var stacked = Boolean(data.stacked);
    var horizontal = isHorizontal(data);
    return data.datasets.map(function (dataset) {
      var fills;
      if (Array.isArray(dataset.colors)) {
        fills = dataset.colors.map(function (color) {
          return color || colors.inkSoft;
        });
      } else {
        fills = dataset.color || colors.green;
      }
      // 4px rounded data-end, square at the baseline. On a stacked bar only
      // the outermost segment (the last dataset) carries the rounded end.
      var radius = function (context) {
        var last = context.chart.data.datasets.length - 1;
        if (stacked && multi && context.datasetIndex !== last) return 0;
        return horizontal
          ? { topLeft: 0, topRight: 4, bottomRight: 4, bottomLeft: 0 }
          : { topLeft: 4, topRight: 4, bottomRight: 0, bottomLeft: 0 };
      };
      return {
        label: dataset.label || "",
        data: dataset.data.map(function (value) {
          return Number(value) || 0;
        }),
        backgroundColor: fills,
        // A 2px surface-coloured border is the gap between stacked segments
        // (and adjacent series bars), never a border around the mark.
        borderColor: multi ? colors.card : fills,
        borderWidth: multi ? 2 : 0,
        borderRadius: radius,
        borderSkipped: false,
        maxBarThickness: stacked ? 28 : 24,
        categoryPercentage: stacked ? 0.8 : 0.72,
        barPercentage: stacked ? 0.9 : 0.86,
      };
    });
  }

  function shortLabel(label, limit) {
    var text = String(label == null ? "" : label);
    if (text.length <= limit) return text;
    return text.slice(0, limit - 1) + "\u2026";
  }

  function buildOptions(data, colors) {
    var horizontal = isHorizontal(data);
    var valueAxis = {
      beginAtZero: true,
      grid: { color: colors.line, tickLength: 0 },
      border: { display: false },
      ticks: {
        color: colors.inkSoft,
        font: { family: colors.font, size: 11 },
        precision: 0,
        callback: function (value) {
          return formatNumber(value);
        },
      },
      stacked: Boolean(data.stacked),
    };
    var categoryAxis = {
      grid: { display: false },
      border: { color: colors.line },
      ticks: {
        color: colors.ink,
        font: { family: colors.font, size: 12 },
        autoSkip: false,
        callback: function (value) {
          return shortLabel(this.getLabelForValue(value), 24);
        },
      },
      stacked: Boolean(data.stacked),
    };
    var scales = horizontal
      ? { x: valueAxis, y: categoryAxis }
      : { x: categoryAxis, y: valueAxis };

    var unit = data.unit || "";
    return {
      indexAxis: horizontal ? "y" : "x",
      responsive: true,
      maintainAspectRatio: false,
      animation: { duration: 220 },
      interaction: {
        mode: "index",
        intersect: false,
        axis: horizontal ? "y" : "x",
      },
      scales: scales,
      plugins: {
        legend: {
          display: data.datasets.length > 1,
          position: "bottom",
          labels: {
            color: colors.inkSoft,
            boxWidth: 10,
            boxHeight: 10,
            usePointStyle: true,
            pointStyle: "rectRounded",
            padding: 14,
            font: { family: colors.font, size: 12 },
          },
        },
        tooltip: {
          backgroundColor: colors.ink,
          titleColor: colors.card,
          bodyColor: colors.card,
          padding: 10,
          cornerRadius: 8,
          displayColors: data.datasets.length > 1,
          callbacks: {
            title: function (items) {
              if (!items || !items.length) return "";
              return String(data.labels[items[0].dataIndex] || "");
            },
            label: function (context) {
              var label = context.dataset.label || "";
              var value = formatNumber(context.parsed[horizontal ? "x" : "y"]);
              var suffix = unit ? " " + unit : "";
              return (label ? label + ": " : "") + value + suffix;
            },
            afterLabel: function (context) {
              if (!Array.isArray(data.meta)) return "";
              var line = data.meta[context.dataIndex];
              return line ? String(line) : "";
            },
          },
        },
      },
    };
  }

  function destroyExisting(canvas) {
    if (window.Chart && typeof window.Chart.getChart === "function") {
      var live = window.Chart.getChart(canvas);
      if (live && typeof live.destroy === "function") {
        try {
          live.destroy();
        } catch (error) {
          /* a chart already disposed by a swap should not stop the next one */
        }
      }
    }
    if (!registry) return;
    var chart = registry.get(canvas);
    if (chart && typeof chart.destroy === "function") {
      try {
        chart.destroy();
      } catch (error) {
        /* already destroyed above */
      }
    }
    registry.delete(canvas);
  }

  function initCanvas(canvas) {
    var ChartLib = window.Chart;
    if (!ChartLib) return;
    var scriptId = canvas.getAttribute("data-chart-source");
    var data = readData(scriptId);
    if (!hasData(data)) return;

    var colors = theme();
    destroyExisting(canvas);
    // The card is hidden by CSS until it has a chart to show: with scripts
    // off or Chart.js missing, the page falls back to the table and the card
    // leaves no empty box behind. Reveal it before Chart.js measures the
    // frame, so the canvas gets its real height.
    var card = canvas.closest ? canvas.closest(".viz-card") : null;
    if (card) card.classList.add("viz-ready");
    try {
      var chart = new ChartLib(canvas.getContext("2d"), {
        type: "bar",
        data: {
          labels: data.labels,
          datasets: datasetsFor(data, colors),
        },
        options: buildOptions(data, colors),
      });
      if (registry) registry.set(canvas, chart);
    } catch (error) {
      if (card) card.classList.remove("viz-ready");
      /* A missing canvas context or bad data must not break the page; the
         table beside the chart is the fallback. */
      if (window.console && console.warn) {
        console.warn("Chart could not be drawn:", error);
      }
    }
  }

  function initCharts(root) {
    if (!window.Chart) return;
    var scope = root && root.querySelectorAll ? root : document;
    var canvases = scope.querySelectorAll("canvas[data-chart-source]");
    Array.prototype.forEach.call(canvases, function (canvas) {
      if (canvas.getAttribute("data-chart-ready")) return;
      canvas.setAttribute("data-chart-ready", "1");
      initCanvas(canvas);
    });
  }

  function onReady() {
    if (!window.Chart) {
      // The vendor script may still be loading if the page was cached oddly;
      // try once more when the load event fires, then give up silently.
      window.addEventListener("load", function () {
        initCharts(document);
      });
      return;
    }
    initCharts(document);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", onReady);
  } else {
    onReady();
  }

  // Public figures panels are swapped in by HTMX every 20 s: destroy the
  // charts about to be replaced, then rebuild the ones in the new markup.
  // htmx:afterSwap bubbles, so one listener on document catches panels at any
  // depth. The JSON data scripts are type="application/json" so HTMX leaves
  // them in place; readData() finds each by its id.
  document.addEventListener("htmx:beforeSwap", function (event) {
    var target = event && event.detail && event.detail.target;
    if (!target || !target.querySelectorAll) return;
    Array.prototype.forEach.call(
      target.querySelectorAll("canvas[data-chart-source]"),
      destroyExisting
    );
  });

  document.addEventListener("htmx:afterSwap", function (event) {
    var target = event && event.detail && event.detail.target;
    if (target) {
      initCharts(target);
      // A swap can also replace the panel ancestor itself; re-scan it too.
      if (target.closest) {
        var panel = target.closest(".figures-panel, .chart-card");
        if (panel && panel !== target) initCharts(panel);
      }
    }
  });

  window.ElectionCharts = { initCharts: initCharts };
})();
