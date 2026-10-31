// 노드 테스트에서는 CSS 모듈을 읽을 수 없으므로 클래스 이름을 그대로 돌려주는 빈 모듈로 대신한다.
require.extensions['.css'] = module => {
  module.exports = new Proxy({}, { get: (_, key) => (key === '__esModule' ? false : String(key)) });
};
