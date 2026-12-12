// CA (ICAI new scheme) stages, groups and papers. Shared by the server (require) and the browser (window.CATALOG).
(function (root) {
  const STAGES = [
    { id: 'foundation', name: 'Foundation', short: 'Found.', groups: [] },
    { id: 'inter', name: 'Intermediate', short: 'Inter', groups: ['g1', 'g2', 'both'] },
    { id: 'final', name: 'Final', short: 'Final', groups: ['g1', 'g2', 'both'] },
  ];
  const GROUPS = { g1: 'Group I', g2: 'Group II', both: 'Both groups' };

  const SUBJECTS = [
    // Foundation
    { id: 'f-acc', stage: 'foundation', group: null, paper: 1, name: 'Accounting', short: 'Accounts' },
    { id: 'f-law', stage: 'foundation', group: null, paper: 2, name: 'Business Laws', short: 'Law' },
    { id: 'f-qa', stage: 'foundation', group: null, paper: 3, name: 'Quantitative Aptitude', short: 'Maths, LR & Stats' },
    { id: 'f-eco', stage: 'foundation', group: null, paper: 4, name: 'Business Economics', short: 'Economics' },
    // Intermediate
    { id: 'i-aa', stage: 'inter', group: 'g1', paper: 1, name: 'Advanced Accounting', short: 'Adv. Accounts' },
    { id: 'i-law', stage: 'inter', group: 'g1', paper: 2, name: 'Corporate and Other Laws', short: 'Law' },
    { id: 'i-tax', stage: 'inter', group: 'g1', paper: 3, name: 'Taxation (Income Tax & GST)', short: 'Taxation' },
    { id: 'i-cma', stage: 'inter', group: 'g2', paper: 4, name: 'Cost and Management Accounting', short: 'Costing' },
    { id: 'i-audit', stage: 'inter', group: 'g2', paper: 5, name: 'Auditing and Ethics', short: 'Audit' },
    { id: 'i-fmsm', stage: 'inter', group: 'g2', paper: 6, name: 'Financial Management & Strategic Management', short: 'FM & SM' },
    // Final
    { id: 'fi-fr', stage: 'final', group: 'g1', paper: 1, name: 'Financial Reporting', short: 'FR' },
    { id: 'fi-afm', stage: 'final', group: 'g1', paper: 2, name: 'Advanced Financial Management', short: 'AFM' },
    { id: 'fi-audit', stage: 'final', group: 'g1', paper: 3, name: 'Advanced Auditing, Assurance & Professional Ethics', short: 'Audit' },
    { id: 'fi-dt', stage: 'final', group: 'g2', paper: 4, name: 'Direct Tax Laws & International Taxation', short: 'DT' },
    { id: 'fi-idt', stage: 'final', group: 'g2', paper: 5, name: 'Indirect Tax Laws', short: 'IDT' },
    { id: 'fi-ibs', stage: 'final', group: 'g2', paper: 6, name: 'Integrated Business Solutions', short: 'IBS' },
  ];

  const ROOM_TYPES = {
    study: { id: 'study', name: 'Study room', desc: 'Silent focus. Camera-verified timer and session logs.' },
    doubt: { id: 'doubt', name: 'Doubt room', desc: 'Break and doubt solving. Talk, draw and ask Focus AI.' },
  };

  const MATERIAL_KINDS = {
    book: 'Study material',
    rtp: 'RTP',
    mtp: 'MTP',
    pyq: 'Past paper',
    notes: 'Notes / summary',
    other: 'Other',
  };

  const OFFICIAL_LINKS = [
    { title: 'ICAI BoS Knowledge Portal', desc: 'Official study material, RTPs, MTPs and past question papers for every level.', url: 'https://www.icai.org/post/bos-knowledge-portal' },
    { title: 'BoS Live classes', desc: 'Free live and recorded lectures from the ICAI Board of Studies.', url: 'https://boslive.icai.org/' },
    { title: 'BoS announcements', desc: 'Exam schedules, MTP series dates and syllabus updates.', url: 'https://www.icai.org/category/bos-important-announcements' },
    { title: 'ICAI students section', desc: 'Registration, exam forms, results and student services.', url: 'https://www.icai.org/students.shtml?mod=2' },
  ];

  const subject = (id) => SUBJECTS.find((s) => s.id === id) || null;
  const stage = (id) => STAGES.find((s) => s.id === id) || null;
  const subjectsFor = (stageId, group) => SUBJECTS.filter((s) => s.stage === stageId && (!group || group === 'both' || !s.group || s.group === group));
  // room ids look like "i-tax-study" / "i-tax-doubt"
  function parseRoom(roomId) {
    const m = /^(.+)-(study|doubt)$/.exec(String(roomId || ''));
    if (!m) return null;
    const s = subject(m[1]);
    return s ? { id: roomId, subject: s, type: m[2], typeInfo: ROOM_TYPES[m[2]] } : null;
  }
  const roomId = (subjectId, type) => `${subjectId}-${type}`;

  const C = { STAGES, GROUPS, SUBJECTS, ROOM_TYPES, MATERIAL_KINDS, OFFICIAL_LINKS, subject, stage, subjectsFor, parseRoom, roomId };
  if (typeof module !== 'undefined' && module.exports) module.exports = C;
  else root.CATALOG = C;
})(typeof window !== 'undefined' ? window : globalThis);
