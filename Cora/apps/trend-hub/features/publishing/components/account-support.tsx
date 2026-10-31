import type { CSSProperties } from 'react';

const cell: CSSProperties = {
  padding: '12px',
  textAlign: 'left',
  verticalAlign: 'top',
  whiteSpace: 'normal',
  overflow: 'visible',
  overflowWrap: 'anywhere',
  borderBottom: '1px solid hsl(var(--border))',
};
const instagramRead =
  '승인·브랜드 지정 후 계정명, 팔로워, 게시물, 좋아요·댓글을 명시적으로 읽습니다.';
const manualRead =
  '자동 수집은 없습니다. 계정 숫자를 입력 칸에 적거나 시트에서 복사해 붙여 넣을 수 있습니다.';

/** Describes Cora's implemented paths; it does not infer a connected account's permissions. */
export function AccountSupport() {
  return (
    <section aria-label="계정 종류별 연결·수집 안내">
      <h2>계정 종류별 연결·수집 안내</h2>
      <p>
        연결 없이도 브랜드와 운영 방향을 저장하고 제작을 시작할 수 있습니다. 아래 표는 현재 Cora에서
        사용할 수 있는 경로입니다.
      </p>
      <div
        role="region"
        aria-label="계정 지원표 가로 스크롤"
        tabIndex={0}
        style={{ overflowX: 'auto', maxWidth: '100%' }}
      >
        <table
          style={{
            width: '100%',
            minWidth: 540,
            borderCollapse: 'collapse',
            tableLayout: 'fixed',
            fontSize: 14,
            lineHeight: 1.6,
          }}
        >
          <caption style={{ textAlign: 'left', fontWeight: 600, padding: '8px 0' }}>
            Cora의 현재 연결·수집 범위
          </caption>
          <thead>
            <tr>
              <th scope="col" style={{ ...cell, width: '24%' }}>
                플랫폼·계정 종류
              </th>
              <th scope="col" style={{ ...cell, width: '28%' }}>
                공식 승인 연결
              </th>
              <th scope="col" style={cell}>
                현재 자료 가져오기
              </th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <th scope="row" style={cell}>
                Instagram 개인
              </th>
              <td style={cell}>현재 Cora 연결 대상이 아닙니다.</td>
              <td style={cell}>{manualRead}</td>
            </tr>
            <tr>
              <th scope="row" style={cell}>
                Instagram 비즈니스
              </th>
              <td style={cell}>
                읽기 권한 연결 경로가 있습니다. 실제 허용 권한 확인이 필요합니다.
              </td>
              <td style={cell}>{instagramRead}</td>
            </tr>
            <tr>
              <th scope="row" style={cell}>
                Instagram 크리에이터
              </th>
              <td style={cell}>
                읽기 권한 연결 경로가 있습니다. 실제 허용 권한 확인이 필요합니다.
              </td>
              <td style={cell}>{instagramRead}</td>
            </tr>
            <tr>
              <th scope="row" style={cell}>
                YouTube
              </th>
              <td style={cell}>Cora의 공식 승인 연결은 아직 지원하지 않습니다.</td>
              <td style={cell}>{manualRead}</td>
            </tr>
            <tr>
              <th scope="row" style={cell}>
                TikTok
              </th>
              <td style={cell}>Cora의 공식 승인 연결은 아직 지원하지 않습니다.</td>
              <td style={cell}>{manualRead}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p>
        Instagram을 인사이트 권한까지 허락해 연결하면 게시물별 저장·공유·조회·도달도 가져와 진단에
        씁니다. 비즈니스·크리에이터 세부 유형도 연결할 때 함께 확인합니다. 응답에서 유형을 확인하지
        못한 경우에만 수집 자료에는 ‘프로페셔널 · 세부 유형 미확인’으로 표시하고 동급 계정 비교에서
        제외합니다.
      </p>
      <p>
        읽기 연결은 기본 정보·인사이트 권한을 요청하지만, 요청한 범위가 실제 허용되었다는 뜻은
        아닙니다. 승인된 계정과 기능별 권한은 별도 확인이 필요하며 연결만으로 수집하거나 게시하지
        않습니다.
      </p>
      <p>
        직접 입력한 자료의 계정 종류는 입력한 분류입니다. 공식 연결이나 권한 허용의 증거가 아닙니다.
        공개 관찰로 비공개 인사이트를 확인할 수 없으며, 없는 지표는 0 대신 자료 없음으로 남깁니다.
      </p>
    </section>
  );
}
