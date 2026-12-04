import React, { useEffect, useRef } from 'react';
import * as echarts from 'echarts';

export function EChartBox({
  option,
  height = 300,
  onChartClick,
}: {
  option: echarts.EChartsOption;
  height?: number;
  onChartClick?: (params: any) => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<echarts.ECharts | null>(null);

  useEffect(() => {
    if (!containerRef.current) return;
    const chart = echarts.init(containerRef.current);
    chartRef.current = chart;

    const handleResize = () => chart.resize();
    window.addEventListener('resize', handleResize);
    return () => {
      window.removeEventListener('resize', handleResize);
      chart.dispose();
      chartRef.current = null;
    };
  }, []);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    chart.setOption(option, true);
  }, [option]);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    chart.off('click');
    if (onChartClick) {
      chart.on('click', onChartClick);
    }
  }, [onChartClick]);

  return <div ref={containerRef} style={{ width: '100%', height }} />;
}
