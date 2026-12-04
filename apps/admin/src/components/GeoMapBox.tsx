import React, { useEffect, useRef } from 'react';
import L from 'leaflet';

export interface GeoDistrictPoint {
  district: string;
  orders_count: number;
  revenue: number | string;
  lat: number;
  lng: number;
}

export function GeoMapBox({
  points,
  selectedDistrict,
  onSelectDistrict,
}: {
  points: GeoDistrictPoint[];
  selectedDistrict?: string;
  onSelectDistrict: (district: string) => void;
}) {
  const mapDivRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerRef = useRef<L.LayerGroup | null>(null);

  useEffect(() => {
    if (!mapDivRef.current || mapRef.current) return;
    const map = L.map(mapDivRef.current).setView([10.7769, 106.7009], 12);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap',
    }).addTo(map);
    const layer = L.layerGroup().addTo(map);
    mapRef.current = map;
    layerRef.current = layer;

    return () => {
      map.remove();
      mapRef.current = null;
      layerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const layer = layerRef.current;
    if (!layer) return;
    layer.clearLayers();

    const maxOrders = Math.max(1, ...points.map((p) => Number(p.orders_count)));
    for (const p of points) {
      if (!p.lat || !p.lng) continue;
      const ratio = Number(p.orders_count) / maxOrders;
      const isSelected = selectedDistrict === p.district;
      const marker = L.circleMarker([Number(p.lat), Number(p.lng)], {
        radius: 10 + ratio * 18,
        color: isSelected ? '#dc2626' : '#0f4c92',
        weight: isSelected ? 3 : 2,
        fillColor: isSelected ? '#f87171' : '#38bdf8',
        fillOpacity: 0.65,
      });
      marker.bindTooltip(
        `<strong>${p.district}</strong><br/>Đơn: ${p.orders_count}<br/>Doanh thu: ${Number(p.revenue).toLocaleString('vi-VN')}đ`,
      );
      marker.on('click', () => onSelectDistrict(p.district));
      marker.addTo(layer);
    }
  }, [points, selectedDistrict, onSelectDistrict]);

  return <div ref={mapDivRef} className="w-full h-[300px] rounded-xl overflow-hidden border border-slate-200 z-0" />;
}
