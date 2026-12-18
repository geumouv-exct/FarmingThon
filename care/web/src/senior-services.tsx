import { ExternalLink } from 'lucide-react';
import type { Service } from '../../shared/care-demo';

export function ServiceList({services}: {services: Service[] | null}) {
  if (!services) return <p role="status">추천 서비스를 불러오지 못했어요.</p>;
  if (!services.length) return <p>이번 통화 결과에 맞는 추천 서비스가 없어요.</p>;
  return <div className="senior-service-list">
    {services.map(item => <details key={item.서비스ID}>
      <summary>{item.서비스명}</summary>
      <span>{item.항목} · {item.연결방식}</span>
      <p>{item.이유}</p>
      {item.자격확인 && <strong>소득 등 신청 자격을 확인해 주세요.</strong>}
      {item.신청방법 && <p>신청 방법 · {item.신청방법}</p>}
      {item.문의처 && <p>문의 · {item.문의처}</p>}
      {item.링크?.startsWith('https://') && <a href={item.링크} target="_blank" rel="noopener noreferrer"
        aria-label={item.서비스명 + ' 안내 새 창에서 열기'}>서비스 안내 보기 <ExternalLink size={18}/></a>}
    </details>)}
  </div>;
}
