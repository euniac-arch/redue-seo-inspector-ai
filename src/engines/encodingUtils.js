/**
 * HTML 파일 인코딩 감지/보존 유틸리티
 * 업로드된 원본 파일의 실제 인코딩(UTF-8, EUC-KR, CP949 등)을 감지해서
 * 디코딩(→ 내부 처리용 문자열) / 인코딩(→ 저장용 바이트)을 대칭적으로 수행한다.
 * 이렇게 해야 EUC-KR로 작성된 구형 사이트도 재저장 시 인코딩이 깨지지 않는다.
 */

const iconv = require('iconv-lite');

const CHARSET_ALIASES = {
  utf8: 'utf-8',
  'ks_c_5601-1987': 'euc-kr',
  ks_c_5601: 'euc-kr',
  'x-euc-kr': 'euc-kr',
  ms949: 'cp949',
  'windows-31j': 'shift_jis',
  'x-sjis': 'shift_jis',
};

function normalizeCharsetName(name) {
  if (!name) return 'utf-8';
  const lower = String(name).trim().toLowerCase();
  return CHARSET_ALIASES[lower] || lower;
}

function detectBom(buffer) {
  if (buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) return 'utf-8';
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) return 'utf-16le';
  if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) return 'utf-16be';
  return null;
}

/**
 * <meta charset="..."> 또는 <meta http-equiv="Content-Type" content="...charset=..."> 를
 * 원본 바이트에서 감지한다. 선언부는 항상 ASCII 범위이므로 latin1로 안전하게 스캔 가능.
 */
function detectHtmlCharset(buffer) {
  const bom = detectBom(buffer);
  if (bom) return bom;

  const head = buffer.slice(0, 4096).toString('latin1');

  const metaCharset = head.match(/<meta[^>]+charset\s*=\s*["']?\s*([a-zA-Z0-9_-]+)/i);
  if (metaCharset) return normalizeCharsetName(metaCharset[1]);

  const httpEquiv = head.match(
    /http-equiv\s*=\s*["']?content-type["']?[^>]*content\s*=\s*["'][^"']*charset=([a-zA-Z0-9_-]+)/i
  );
  if (httpEquiv) return normalizeCharsetName(httpEquiv[1]);

  return 'utf-8';
}

/**
 * @returns {{ text: string, charset: string }} - text는 항상 JS(UTF-16) 문자열,
 * charset은 재저장 시 사용할 "원본" 인코딩 이름.
 */
/** 선행 BOM(U+FEFF)을 제거한다. Windows 에디터가 저장한 UTF-8 BOM은 파서 오동작을 유발한다. */
function stripLeadingBom(text) {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

function decodeHtmlBuffer(buffer) {
  const charset = detectHtmlCharset(buffer);
  try {
    if (charset === 'utf-8' || charset === 'ascii' || charset === 'us-ascii') {
      return { text: stripLeadingBom(buffer.toString('utf8')), charset: 'utf-8' };
    }
    if (iconv.encodingExists(charset)) {
      return { text: stripLeadingBom(iconv.decode(buffer, charset)), charset };
    }
  } catch {
    // fall through to utf-8 best-effort
  }
  return { text: stripLeadingBom(buffer.toString('utf8')), charset: 'utf-8' };
}

/** decodeHtmlBuffer로 감지한 charset과 동일한 인코딩으로 다시 바이트를 생성한다. */
function encodeHtmlText(text, charset) {
  try {
    if (!charset || charset === 'utf-8' || charset === 'ascii' || charset === 'us-ascii') {
      return Buffer.from(text, 'utf8');
    }
    if (iconv.encodingExists(charset)) {
      return iconv.encode(text, charset);
    }
  } catch {
    // fall through
  }
  return Buffer.from(text, 'utf8');
}

module.exports = {
  detectHtmlCharset,
  decodeHtmlBuffer,
  encodeHtmlText,
  normalizeCharsetName,
};
