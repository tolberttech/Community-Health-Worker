// First set of health talks. Admins can change them in the app.
import { uuid } from '../public/shared/util.js';

const TALKS = [
  ['Malaria', 'Stop malaria', [
    'Sleep under a treated mosquito net every night, all year.',
    'Children under 5 and pregnant women must always have a net.',
    'Clear standing water and cut the bush around the house.',
    'Fever? Come for a malaria test the same day. Do not wait.',
    'Finish all the malaria medicine, even when you feel better.']],
  ['Diarrhoea', 'When a child has running stomach', [
    'Give ORS and more to drink after every loose stool.',
    'Keep breastfeeding and keep giving food.',
    'Give zinc for the number of days the health worker tells you.',
    'Go to the clinic fast if you see blood, sunken eyes, or the child cannot drink.']],
  ['Clean hands', 'Wash hands with soap', [
    'Wash after the toilet and after cleaning a child.',
    'Wash before cooking, eating and feeding a child.',
    'Use soap and running water. Rub for 20 seconds.',
    'No soap? Use clean ash and water.']],
  ['Safe water', 'Keep drinking water safe', [
    'Take water from a pump or protected well.',
    'Boil the water or treat it with chlorine before you drink.',
    'Keep it in a clean container with a cover.',
    'Do not put hands or dirty cups in the water.',
    'Use a latrine. Keep toilets far from wells and creeks.']],
  ['Pregnancy', 'Healthy pregnancy', [
    'Go to the clinic as soon as you know you are pregnant.',
    'Go to every clinic visit, even when you feel well.',
    'Take your iron and folic acid tablets every day.',
    'Take the malaria prevention medicine at the clinic.',
    'Plan now: choose the facility, save money, find transport and a companion.']],
  ['Pregnancy', 'Danger signs in pregnancy: go now', [
    'Bleeding from the vagina.',
    'Bad headache, blurred vision, or swollen face and hands.',
    'Fits (convulsions).',
    'Fever or bad belly pain.',
    'The baby stops moving, or water breaks early.',
    'If you see one sign, go to the health facility now. Do not wait.']],
  ['Newborn', 'Care for the new baby', [
    'Put the baby to the breast in the first hour.',
    'Keep the baby warm, skin to skin with the mother.',
    'Wait at least one day before the first bath.',
    'Keep the cord clean and dry. Do not put anything on it unless the clinic gives it.',
    'Go now if the baby does not feed, is hot or cold, or breathes fast.']],
  ['Food', 'Breast milk and good food', [
    'Give only breast milk for the first 6 months. No water, no other food.',
    'From 6 months, add soft food and keep breastfeeding to 2 years or more.',
    'Mix foods: rice or cassava, beans or fish or egg, greens, and fruit.',
    'Feed a sick child small amounts many times.',
    'A thin child or swollen feet means the child needs a check today.']],
  ['Vaccines', 'Vaccines protect children', [
    'Vaccines are safe and free at public clinics.',
    'Start at birth and finish every dose on the card.',
    'Keep the card safe. Bring it to every visit.',
    'Missed a dose? Go back. The clinic will help the child catch up.',
    'A small fever or sore arm can happen and goes away.']],
  ['Ebola and Lassa', 'Fever with bleeding: stay safe', [
    'Do not touch a person who is sick with fever and bleeding, or their body fluids.',
    'Do not wash or touch the body of a person who died this way.',
    'Call the health worker right away. Early care saves lives.',
    'Keep rats out: cover food and clean the house.',
    'Do not touch or eat animals found sick or dead.']],
  ['Family planning', 'Space your children', [
    'Waiting 2 years after a birth before the next pregnancy is safer for mother and child.',
    'There are many safe methods. The clinic can help you choose.',
    'Methods stop pregnancy only while you use them, except operations.',
    'Condoms also protect from HIV and other infections.',
    'Your choice is private.']],
  ['Coughing', 'Cough and TB', [
    'Cover your mouth when you cough or sneeze.',
    'A cough for 2 weeks or more needs a TB test.',
    'TB can be cured. The medicine is free.',
    'Take TB medicine every day until the clinic says stop.',
    'A child who breathes fast or whose chest pulls in needs care now.']],
];

export function seedMessages(db) {
  if (db.get('SELECT 1 FROM messages LIMIT 1')) return;
  TALKS.forEach(([topic, title, points], i) => {
    db.run('INSERT INTO messages VALUES (?,?,?,?,?,1)', uuid(), topic, title, JSON.stringify(points), i);
  });
}
