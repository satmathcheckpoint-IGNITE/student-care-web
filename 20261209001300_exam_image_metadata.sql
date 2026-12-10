alter policy exam_image_authorized_download on storage.objects
using (bucket_id='exam-images'
  and storage.allow_any_operation(array['storage.object.get_authenticated','storage.object.get_authenticated_info'])
  and student_care_private.can_download_exam_image(name));
