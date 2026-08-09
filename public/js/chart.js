/**
 * Chart.js 렌더링 유틸리티
 * 레이더 차트 및 바 차트를 안전하게 생성/갱신합니다.
 */

const CHART_COLORS = {
  primary: '#3b82f6',
  accent: '#8b5cf6',
  fill: 'rgba(59, 130, 246, 0.2)',
  grid: 'rgba(51, 65, 85, 0.5)',
  text: '#64748b',
  labels: '#cbd5e1',
};

const CATEGORY_LABELS = ['보안', 'Meta/기술', 'Schema', '성능/CWV', 'AI Visibility'];

function getDashboardChartTheme() {
  const isDark =
    typeof document !== 'undefined' &&
    (document.documentElement.classList.contains('dark') ||
      document.documentElement.classList.contains('dark-mode'));
  const isLight = !isDark;
  return {
    text: isLight ? '#0f172a' : '#c9d9ff',
    grid: isLight ? 'rgba(0, 0, 0, 0.1)' : 'rgba(51, 65, 85, 0.5)',
    labels: isLight ? '#0f172a' : '#cbd5e1',
  };
}

function scoresToArray(scores) {
  return [
    scores.security ?? 0,
    scores.meta ?? 0,
    scores.schema ?? 0,
    scores.performance ?? 0,
    scores.aiVisibility ?? 0,
  ];
}

function destroyChart(instanceKey) {
  if (window[instanceKey]) {
    window[instanceKey].destroy();
    window[instanceKey] = null;
  }
}

function getChartContext(canvasId) {
  const canvas = document.getElementById(canvasId);
  if (!canvas) return null;
  return canvas.getContext('2d');
}

function applyDashboardChartTheme(chart) {
  if (!chart?.options) return;
  const theme = getDashboardChartTheme();
  const scaleR = chart.options.scales?.r;
  if (scaleR) {
    scaleR.ticks = { ...(scaleR.ticks || {}), color: theme.text, backdropColor: 'transparent' };
    scaleR.pointLabels = { ...(scaleR.pointLabels || {}), color: theme.labels };
    scaleR.grid = { ...(scaleR.grid || {}), color: theme.grid };
    scaleR.angleLines = { ...(scaleR.angleLines || {}), color: theme.grid };
  }
  if (chart.options.scales?.y) {
    chart.options.scales.y.ticks = { ...(chart.options.scales.y.ticks || {}), color: theme.text };
    chart.options.scales.y.grid = { ...(chart.options.scales.y.grid || {}), color: theme.grid };
  }
  if (chart.options.scales?.x) {
    chart.options.scales.x.ticks = { ...(chart.options.scales.x.ticks || {}), color: theme.labels };
  }
  chart.update('none');
}

function updateDashboardChartsTheme() {
  applyDashboardChartTheme(window.seoRadarChart);
  applyDashboardChartTheme(window.seoBarChart);
}

function renderRadarChart(canvasId, scores) {
  const ctx = getChartContext(canvasId);
  if (!ctx || typeof Chart === 'undefined') return null;

  destroyChart('seoRadarChart');
  const theme = getDashboardChartTheme();

  window.seoRadarChart = new Chart(ctx, {
    type: 'radar',
    data: {
      labels: CATEGORY_LABELS,
      datasets: [
        {
          label: 'SEO 카테고리 점수',
          data: scoresToArray(scores),
          backgroundColor: CHART_COLORS.fill,
          borderColor: CHART_COLORS.primary,
          pointBackgroundColor: CHART_COLORS.accent,
          pointBorderColor: '#fff',
          pointHoverBackgroundColor: '#fff',
          pointHoverBorderColor: CHART_COLORS.accent,
          borderWidth: 2.5,
          pointRadius: 4,
          pointHoverRadius: 6,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      scales: {
        r: {
          min: 0,
          max: 100,
          ticks: {
            color: theme.text,
            stepSize: 20,
            backdropColor: 'transparent',
          },
          grid: { color: theme.grid },
          angleLines: { color: theme.grid },
          pointLabels: {
            color: theme.labels,
            font: { size: 13, weight: 'bold' },
          },
        },
      },
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label(context) {
              return `${context.label}: ${context.raw}점`;
            },
          },
        },
      },
    },
  });

  return window.seoRadarChart;
}

function renderBarChart(canvasId, scores) {
  const ctx = getChartContext(canvasId);
  if (!ctx || typeof Chart === 'undefined') return null;

  destroyChart('seoBarChart');
  const theme = getDashboardChartTheme();

  const data = scoresToArray(scores);

  window.seoBarChart = new Chart(ctx, {
    type: 'bar',
    data: {
      labels: CATEGORY_LABELS,
      datasets: [
        {
          label: '점수',
          data,
          backgroundColor: data.map((v) => {
            if (v >= 80) return 'rgba(5, 150, 105, 0.7)';
            if (v >= 50) return 'rgba(217, 119, 6, 0.7)';
            return 'rgba(220, 38, 38, 0.7)';
          }),
          borderColor: theme.grid,
          borderWidth: 1,
          borderRadius: 8,
          barThickness: 28,
          maxBarThickness: 36,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      scales: {
        y: {
          min: 0,
          max: 100,
          ticks: { color: theme.text, stepSize: 20 },
          grid: { color: theme.grid },
        },
        x: {
          ticks: { color: theme.labels, font: { size: 11 } },
          grid: { display: false },
        },
      },
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label(context) {
              return `${context.raw}점`;
            },
          },
        },
      },
    },
  });

  return window.seoBarChart;
}

function renderAllCharts(scores) {
  renderRadarChart('radar-chart', scores);
  renderBarChart('bar-chart', scores);
}

if (typeof document !== 'undefined' && !document.documentElement.dataset.dashChartObserver) {
  const observer = new MutationObserver(() => {
    updateDashboardChartsTheme();
  });
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  document.documentElement.dataset.dashChartObserver = '1';
}

window.renderRadarChart = renderRadarChart;
window.renderBarChart = renderBarChart;
window.renderAllCharts = renderAllCharts;
window.updateDashboardChartsTheme = updateDashboardChartsTheme;
