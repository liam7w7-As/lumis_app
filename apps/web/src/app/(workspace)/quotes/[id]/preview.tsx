import { useLocalSearchParams } from 'expo-router';
import { DocumentPreview } from '../../../../components/DocumentPreview';
export default function Preview(){const {id}=useLocalSearchParams<{id:string}>();return <DocumentPreview key={id} kind="quote" id={Number(id)}/>;}
