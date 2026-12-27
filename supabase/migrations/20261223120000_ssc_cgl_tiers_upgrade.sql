-- SSC CGL Examination Upgrade:
-- 1. Safely rename existing `ssc-cgl` (Tier 1) to `SSC CGL Prelims (Tier 1)` without modifying id, slug, tests, questions, or attempts.
-- 2. Register independent `ssc-cgl-mains` (`SSC CGL Mains (Tier 2)`) exam row, preparation categories, and configurable blueprints.
-- Additive and idempotent.

UPDATE public.exams
SET
  name = 'SSC CGL Prelims (Tier 1)',
  description = 'Practice SSC CGL Prelims (Tier 1) mock tests, PYQs, and topic-wise questions.',
  display_order = 1
WHERE slug = 'ssc-cgl';

DO $$
DECLARE
  v_ssc_group_id bigint;
  v_mains_exam_id bigint;
  v_bp_paper1_id bigint;
  v_bp_dest_id bigint;
  v_bp_paper2_id bigint;
BEGIN
  SELECT id INTO v_ssc_group_id
  FROM public.exam_groups
  WHERE slug = 'ssc'
  LIMIT 1;

  IF v_ssc_group_id IS NULL THEN
    RAISE EXCEPTION 'SSC exam group (slug=ssc) not found';
  END IF;

  -- Push sibling SSC exams after Tier 1 (1) and Tier 2 (2) if currently at order 2
  UPDATE public.exams
  SET display_order = display_order + 1
  WHERE exam_group_id = v_ssc_group_id
    AND slug NOT IN ('ssc-cgl', 'ssc-cgl-mains')
    AND display_order = 2
    AND NOT EXISTS (SELECT 1 FROM public.exams WHERE slug = 'ssc-cgl-mains');

  INSERT INTO public.exams (
    exam_group_id,
    parent_exam_id,
    name,
    slug,
    description,
    display_order,
    is_active
  )
  VALUES (
    v_ssc_group_id,
    NULL,
    'SSC CGL Mains (Tier 2)',
    'ssc-cgl-mains',
    'Practice SSC CGL Mains (Tier 2) Paper I and specialized paper mock tests with configurable modules and analytics.',
    2,
    true
  )
  ON CONFLICT (slug) DO UPDATE SET
    exam_group_id = EXCLUDED.exam_group_id,
    name = EXCLUDED.name,
    description = EXCLUDED.description,
    display_order = 2,
    is_active = true
  RETURNING id INTO v_mains_exam_id;

  -- Preparation categories required for tests FK & catalog
  INSERT INTO public.exam_test_categories (exam_id, code, name, description, display_order)
  VALUES
    (v_mains_exam_id, 'general_mock', 'General Mock Test', 'Full-length Tier 2 Paper I & specialized paper mock tests.', 1),
    (v_mains_exam_id, 'pyq', 'PYQs', 'Previous Year Questions and past SSC CGL Tier 2 papers.', 2),
    (v_mains_exam_id, 'most_expected', 'Most Expected', 'Curated Tier 2 practice sets covering high-yield modules.', 3),
    (v_mains_exam_id, 'topic_wise', 'Topic-wise Questions', 'Practice Tier 2 level questions organized by subject and topic.', 4)
  ON CONFLICT (exam_id, code) DO NOTHING;

  -- Blueprint 1: Paper I Session I (Compulsory for all posts)
  SELECT id INTO v_bp_paper1_id
  FROM public.exam_blueprints
  WHERE exam_id = v_mains_exam_id
    AND stage_code = 'tier_2'
    AND paper_code = 'paper_1'
    AND coalesce(session_code, '') = 'session_1'
  LIMIT 1;

  IF v_bp_paper1_id IS NULL THEN
    INSERT INTO public.exam_blueprints (
      exam_id,
      stage_code,
      stage_name,
      paper_code,
      paper_name,
      session_code,
      session_name,
      duration_minutes,
      total_questions,
      total_marks,
      correct_marks,
      negative_marks,
      timing_mode,
      is_skill_test,
      display_order,
      notes,
      metadata
    )
    VALUES (
      v_mains_exam_id,
      'tier_2',
      'Tier 2',
      'paper_1',
      'Paper I',
      'session_1',
      'Session I',
      135,
      150,
      450.00,
      3.00,
      1.00,
      'sectioned',
      false,
      1,
      'Paper I Session I is compulsory for all SSC CGL Tier 2 posts. Computer Knowledge Module is qualifying in nature.',
      '{"allow_custom_override":true,"qualifying_sections":["Computer Knowledge Module"]}'::jsonb
    )
    RETURNING id INTO v_bp_paper1_id;

    INSERT INTO public.exam_blueprint_sections (
      blueprint_id,
      section_code,
      section_name,
      question_count,
      total_marks,
      duration_minutes,
      correct_marks,
      negative_marks,
      display_order,
      metadata
    )
    VALUES
      (
        v_bp_paper1_id,
        'maths_reasoning',
        'Mathematical Abilities & Reasoning',
        60,
        180.00,
        60,
        3.00,
        1.00,
        1,
        '{"section_label":"Section I (Module I & II)"}'::jsonb
      ),
      (
        v_bp_paper1_id,
        'english_ga',
        'English Language & General Awareness',
        70,
        210.00,
        60,
        3.00,
        1.00,
        2,
        '{"section_label":"Section II (Module I & II)"}'::jsonb
      ),
      (
        v_bp_paper1_id,
        'computer',
        'Computer Knowledge Module',
        20,
        60.00,
        15,
        3.00,
        1.00,
        3,
        '{"section_label":"Section III (Module I)","qualification_type":"qualifying"}'::jsonb
      );
  END IF;

  -- Blueprint 2: Paper I Session II DEST (Skill Test)
  SELECT id INTO v_bp_dest_id
  FROM public.exam_blueprints
  WHERE exam_id = v_mains_exam_id
    AND stage_code = 'tier_2'
    AND paper_code = 'paper_1'
    AND coalesce(session_code, '') = 'session_2'
  LIMIT 1;

  IF v_bp_dest_id IS NULL THEN
    INSERT INTO public.exam_blueprints (
      exam_id,
      stage_code,
      stage_name,
      paper_code,
      paper_name,
      session_code,
      session_name,
      duration_minutes,
      total_questions,
      total_marks,
      correct_marks,
      negative_marks,
      timing_mode,
      is_skill_test,
      display_order,
      notes
    )
    VALUES (
      v_mains_exam_id,
      'tier_2',
      'Tier 2',
      'paper_1',
      'Paper I',
      'session_2',
      'Session II - DEST',
      15,
      NULL,
      NULL,
      0.00,
      0.00,
      'overall',
      true,
      2,
      'Data Entry Speed Test (DEST) qualifying module.'
    );
  END IF;

  -- Blueprint 3: Paper II Statistics (Optional specialized paper for JSO / Statistical Investigator candidates)
  SELECT id INTO v_bp_paper2_id
  FROM public.exam_blueprints
  WHERE exam_id = v_mains_exam_id
    AND stage_code = 'tier_2'
    AND paper_code = 'paper_2'
  LIMIT 1;

  IF v_bp_paper2_id IS NULL THEN
    INSERT INTO public.exam_blueprints (
      exam_id,
      stage_code,
      stage_name,
      paper_code,
      paper_name,
      session_code,
      session_name,
      duration_minutes,
      total_questions,
      total_marks,
      correct_marks,
      negative_marks,
      timing_mode,
      is_skill_test,
      display_order,
      notes,
      metadata
    )
    VALUES (
      v_mains_exam_id,
      'tier_2',
      'Tier 2',
      'paper_2',
      'Paper II (Statistics)',
      NULL,
      NULL,
      120,
      100,
      200.00,
      2.00,
      0.50,
      'overall',
      false,
      3,
      'Optional specialized paper for eligible Junior Statistical Officer (JSO) / Statistical Investigator candidates.',
      '{"optional_eligibility":"JSO / Statistical Investigator"}'::jsonb
    )
    RETURNING id INTO v_bp_paper2_id;

    INSERT INTO public.exam_blueprint_sections (
      blueprint_id,
      section_code,
      section_name,
      question_count,
      total_marks,
      duration_minutes,
      correct_marks,
      negative_marks,
      display_order
    )
    VALUES (
      v_bp_paper2_id,
      'statistics',
      'Statistics',
      100,
      200.00,
      120,
      2.00,
      0.50,
      1
    );
  END IF;
END $$;
