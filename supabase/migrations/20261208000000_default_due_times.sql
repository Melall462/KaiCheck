-- Starting due times for the daily sections. Owners can change each one in the app (Edit this checklist).
update public.checklist_sections s set due_time = v.t::time
from public.checklists k,
  (values
    ('daily-hazard-identification', 'Toys and children''s equipment', '08:00'),
    ('daily-hazard-identification', 'Heating and electrical', '08:00'),
    ('daily-hazard-identification', 'Storage', '08:00'),
    ('daily-hazard-identification', 'General', '08:00'),
    ('daily-hazard-identification', 'Outdoors', '08:00'),
    ('daily-hazard-identification', 'For opening staff', '08:30'),
    ('daily-hazard-identification', 'For closing staff', '17:30'),
    ('over-2-bathroom-cleaning', 'Mid-day', '12:30'),
    ('over-2-bathroom-cleaning', 'End of the day', '17:30'),
    ('under-2-bathroom-cleaning', 'Mid-day', '12:30'),
    ('under-2-bathroom-cleaning', 'End of the day', '17:30'),
    ('daily-kitchen-cleaning', 'Daily tasks', '16:00'),
    ('laundry-cleaning', 'Daily', '16:00')
  ) as v(slug, title, t)
where s.checklist_id = k.id and k.slug = v.slug and s.title = v.title and s.frequency = 'daily';
