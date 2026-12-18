import { useLocalSearchParams } from 'expo-router';
import { DocumentDetail } from '../../../../components/DocumentDetail';
export default function Quote(){const {id}=useLocalSearchParams<{id:string}>();return <DocumentDetail key={id} kind="quote" id={Number(id)}/>;}
